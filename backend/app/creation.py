import json
import logging
import re
from datetime import timedelta
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select, tuple_
from sqlalchemy.exc import IntegrityError

from .agent.context import build_context
from .agent.conversation import ASKS_ADVICE, STOP_WRITING, decide, requested_shot, script_conversation
from .agent.orchestrator import CHAT, reserve_usage
from .models import ConversationTurn, CreationRecord, CreationSession, Project, now
from .project_store import (
    CREATORS, EDITORS, append_version, latest_version, project_access, project_info, project_progress,
    require_revision, storyboard_needs_confirmation,
)
from .providers import ADAPTERS, ProviderError, native_speech_models, route_models
from .security import CurrentUser, Db, limit
from .storyboards import Prompt, Shot, ShotId, StoryboardInput
from .telemetry import observe
from .workspaces import membership

router = APIRouter(tags=["creation"])
log = logging.getLogger("uvicorn.error")
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
Idea = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Kind = Literal["script", "storyboard", "text"]
TextField = Literal["voiceover", "subtitles", "title", "caption"]
Revision = Annotated[int, Field(ge=1)]
EXPIRES = timedelta(minutes=3)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Brief(StrictModel):
    subject: Short = ""
    goal: Short = ""
    platform: Short = ""
    tone: Short = ""
    constraints: Text = ""
    duration: Annotated[int, Field(ge=0, le=120)] = 0


class Segment(StrictModel):
    label: Short
    duration: Annotated[int, Field(ge=2, le=30)]
    voiceover: Text
    subtitle: Text = ""
    visual: Text = ""

    @model_validator(mode="after")
    def require_content(self):
        if not (self.voiceover or self.visual or self.subtitle):
            raise ValueError("这一段需要口播、画面或字幕")
        return self


class Script(StrictModel):
    message: Short
    brief: Brief
    question: Short = ""
    options: list[Short] = Field(default_factory=list, max_length=4)
    segments: list[Segment] = Field(default_factory=list, max_length=16)

    @model_validator(mode="after")
    def validate_response(self):
        if bool(self.question) == bool(self.segments) or sum(item.duration for item in self.segments) > 120:
            raise ValueError("剧本必须包含有效段落或一个待确认问题")
        return self


class Storyboard(StoryboardInput):
    model_config = ConfigDict(extra="forbid")
    message: Short


class Copy(StrictModel):
    message: Short
    voiceover: Text
    subtitles: Text
    title: Short
    caption: Text


outputs = {"script": Script, "storyboard": Storyboard, "text": Copy}
output_examples = {
    "script": {"message": "先确认发布平台。", "brief": {}, "question": "准备发布在哪个平台？",
               "options": ["抖音", "视频号"], "segments": []},
    "storyboard": {"message": "按剧本安排了开场镜头。", "shots": [
        {"id": "s1", "role": "开场", "duration": 4, "shotSize": "近景", "cameraMotion": "慢慢推进",
         "transition": "切", "lighting": "自然光", "script": "这里是今天的第一杯咖啡。",
         "prompt": "窗边咖啡杯", "image_prompt": "窗边木桌上的咖啡杯，晨光从侧面照入",
         "video_prompt": "镜头轻推，杯口升起细薄的蒸汽", "image": "cafe", "altImage": "limestone"}]},
    "text": {"message": "文字稿已整理。", "voiceover": "这里是今天的第一杯咖啡。",
             "subtitles": "清晨第一杯", "title": "清晨第一杯", "caption": "从一杯手冲开始。"},
}
instructions = {
    "script": "输出简报和短视频口播剧本，按开场、主体和结尾安排段落。每段分别提供口播、字幕、估算秒数和 visual（能拍摄的画面方向）。"
              "只有缺少会阻止创作的关键信息时才问一个具体问题，给出快捷回答，segments 留空。",
    "storyboard": "将已确认剧本编为可执行的短视频分镜。保留已确认的口播原意和用户事实。"
                  "每镜 2 到 8 秒。prompt 简述拍摄内容，image_prompt 给出关键帧的构图和光线，video_prompt 给出运镜和动作。"
                  "逐镜填写这三个字段，每项用一两句话表达清楚。指定 shot_id 时保留其 ID，并且只修改该镜。"
                  "image 与 altImage 从可用的示意图键中选取，不能虚构素材已生成。"
                  "若当前已有分镜，遵循修改要求并保留未指定改动的镜头及其 ID。"
                  "完整的一句口播只放在一个镜头。旁边镜头若延续这句声音或只保留现场声，script 填空。",
    "text": "根据已确认剧本制作口播、字幕、发布标题和配文。"
            "如指定改写区块，仅修改该区块。禁止虚构商品事实、价格、活动或功效。",
}


class Start(StrictModel):
    request_key: UUID
    idea: Idea | None = None
    title: Title | None = None
    preset: Literal["cafe", "florist", "boutique"] = "cafe"
    sample_script: Script | None = None

    @model_validator(mode="after")
    def validate_start(self):
        if not (self.title or self.idea):
            raise ValueError("请填写项目名称或创作想法")
        if self.sample_script and not self.sample_script.segments:
            raise ValueError("示例需要完整的剧本")
        return self


class Details(StrictModel):
    expected_revision: Revision
    title: Title
    brief: Brief


class Generate(StrictModel):
    expected_revision: Revision
    request_key: UUID
    kind: Kind
    instruction: Text = ""
    field: TextField | None = None
    base_artifact_id: UUID | None = None
    source_script_id: UUID | None = None
    shot_id: ShotId | None = None
    segment_index: Annotated[int, Field(ge=0, lt=16)] | None = None
    product_ids: Annotated[set[UUID], Field(max_length=4)] = Field(default_factory=set)
    mode: Literal["director", "generate"] = "generate"
    channel: Literal["voice", "text"] = "text"
    defer: bool = False
    retry_of: UUID | None = None


class ShotPrompts(StrictModel):
    shot_id: ShotId
    image_prompt: Prompt
    video_prompt: Prompt


class Revise(StrictModel):
    expected_revision: Revision
    request_key: UUID
    segments: list[Segment] | None = Field(default=None, max_length=16)
    segment_index: Annotated[int, Field(ge=0, lt=16)] | None = None
    text: Copy | None = None
    shot_prompts: ShotPrompts | None = None

    @model_validator(mode="after")
    def one_edit(self):
        if sum(value is not None for value in (self.segments, self.text, self.shot_prompts)) != 1:
            raise ValueError("请选择一种要保存的修改")
        if self.segment_index is not None and self.segments is None:
            raise ValueError("请选择要保存的剧本段落")
        return self


class Confirm(StrictModel):
    expected_revision: Revision
    request_key: UUID | None = None
    shots: list[Shot] | None = Field(default=None, min_length=1, max_length=16)

    @model_validator(mode="after")
    def versioned_edit(self):
        if (self.shots is None) != (self.request_key is None):
            raise ValueError("请提供分镜修改与请求标识")
        if self.shots is not None:
            StoryboardInput(shots=self.shots)
        return self


def generation_expired(record):
    return record.created_at < now() - EXPIRES


def record_view(record):
    status = record.status
    if status == "generating" and generation_expired(record):
        status = "expired"
    return {"id": record.id, "kind": record.kind, "status": status, "source_script_id": record.source_script_id,
            "created_at": record.created_at, "revision": record.expected_revision,
            "instruction": record.request.get("instruction", ""), "channel": record.request.get("channel"),
            "retry_of": record.request.get("retry_of"), "mode": record.request.get("mode"),
            "segment_index": record.request.get("segment_index"),
            "requested_kind": record.request.get("requested_kind"),
            "field": record.request.get("field"), "shot_id": record.request.get("shot_id"),
            "base_artifact_id": record.request.get("base_artifact_id"),
            "product_ids": record.request.get("product_ids", []), "result": record.result}


def recent_records(db, project_id):
    return db.scalars(select(CreationRecord).where(CreationRecord.project_id == project_id)
                      .order_by(CreationRecord.created_at.desc(), CreationRecord.id.desc()).limit(60)).all()


def creation_view(db, project, role, director=False):
    session = db.get(CreationSession, project.id)
    records = recent_records(db, project.id)
    version = latest_version(db, project)
    pinned = (session.confirmed_script_id, session.confirmed_storyboard_id) if session else ()
    text_record = latest_artifact(db, project.id, "text", session.confirmed_script_id) if session and session.confirmed_script_id else None
    required = (*pinned, text_record.id if text_record else None)
    missing = [db.get(CreationRecord, (project.id, record_id)) for record_id in required
               if record_id and all(item.id != record_id for item in records)]
    view = {**project_info(project), "role": role, "idea": session.idea if session else "",
            "storyboard_needs_confirmation": storyboard_needs_confirmation(db, project.id, session),
            "brief": session.brief if session else {},
            "records": [record_view(item) for item in reversed(records) if director or item.kind != "conversation"] +
            [dict(record_view(item), pinned=True) for item in missing if item],
            "confirmed_script_id": session.confirmed_script_id if session else None,
            "confirmed_storyboard_id": session.confirmed_storyboard_id if session else None,
            "storyboard": {"number": version.number, "shots": version.shots} if version else None}
    if director:
        legacy_turns = db.scalars(select(ConversationTurn).where(ConversationTurn.project_id == project.id)
                                  .order_by(ConversationTurn.revision.desc()).limit(50)).all()
        view.update(director_chat=True, progress=project_progress(db, [project])[project.id],
                    history_before=records[-1].id if len(records) == 60 else None,
                    legacy_turns=[{"revision": item.revision, "instruction": item.prompt, "reply": item.reply}
                                  for item in reversed(legacy_turns)])
    return view


def ensure_session(db, project_id, user_id):
    session = db.get(CreationSession, project_id)
    if session is None:
        session = CreationSession(project_id=project_id, created_by=user_id, idea="", brief={})
        db.add(session)
    return session


def get_record(db, project_id, record_id):
    return db.get(CreationRecord, (project_id, record_id)) if record_id else None


def latest_artifact(db, project_id, kind, source_id=None):
    query = select(CreationRecord).where(CreationRecord.project_id == project_id,
                                         CreationRecord.kind == kind, CreationRecord.status == "ready")
    if kind != "script":
        query = query.where(CreationRecord.source_script_id == source_id)
    return db.scalar(query.order_by(CreationRecord.created_at.desc(), CreationRecord.id.desc()).limit(1))


def start_match(db, user_id, request_key):
    return db.scalar(select(CreationSession).where(
        CreationSession.created_by == user_id, CreationSession.request_key == request_key))


@router.post("/workspaces/{workspace_id}/creation", status_code=201)
def start_creation(workspace_id: UUID, data: Start, user: CurrentUser, db: Db, director: bool = False):
    role = membership(db, workspace_id, user.id).role
    if role not in CREATORS:
        raise HTTPException(403, "没有创建项目的权限")
    user_id = user.id
    idea = data.idea or ""
    existing = start_match(db, user_id, data.request_key)
    if not existing:
        project = Project(workspace_id=workspace_id, title=data.title or idea.splitlines()[0][:48],
                          preset=data.preset, revision=1)
        db.add(project)
        db.flush()
        db.add(CreationSession(project_id=project.id, created_by=user_id, request_key=data.request_key,
                               idea=idea, brief=data.sample_script.brief.model_dump() if data.sample_script else {}))
        if data.sample_script:
            db.add(CreationRecord(project_id=project.id, id=uuid4(), created_by=user_id, kind="script", status="ready",
                                  expected_revision=1, request={}, result={**data.sample_script.model_dump(), "version": 1, "sample": True}))
        try:
            db.commit()
            return creation_view(db, project, role, director)
        except IntegrityError:
            db.rollback()
            existing = start_match(db, user_id, data.request_key)
            if not existing:
                raise
    project, _ = project_access(db, existing.project_id, user_id)
    if (project.workspace_id != workspace_id or (data.idea is not None and existing.idea != data.idea)
            or (data.title is not None and project.title != data.title)):
        raise HTTPException(409, "此创作请求已用于另一个项目")
    return creation_view(db, project, role, director)


@router.get("/projects/{project_id}/creation")
def read_creation(project_id: UUID, user: CurrentUser, db: Db, director: bool = False):
    project, role = project_access(db, project_id, user.id)
    return creation_view(db, project, role, director)


@router.get("/projects/{project_id}/creation/history")
def read_history(project_id: UUID, before: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id)
    cursor = get_record(db, project_id, before)
    if cursor is None:
        raise HTTPException(404, "找不到这段对话历史")
    records = db.scalars(select(CreationRecord).where(CreationRecord.project_id == project_id,
                        tuple_(CreationRecord.created_at, CreationRecord.id) < (cursor.created_at, cursor.id))
                        .order_by(CreationRecord.created_at.desc(), CreationRecord.id.desc()).limit(61)).all()
    page = records[:60]
    return {"records": [record_view(item) for item in reversed(page)],
            "history_before": page[-1].id if len(records) > len(page) else None}


@router.put("/projects/{project_id}/creation/details")
def update_details(project_id: UUID, data: Details, user: CurrentUser, db: Db, director: bool = False):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    require_revision(project, data.expected_revision)
    session = ensure_session(db, project.id, user.id)
    project.title = data.title
    session.brief = data.brief.model_dump()
    project.revision += 1
    db.commit()
    return creation_view(db, project, role, director)


def create_mock(kind, context):
    idea = (context["idea"] or context["instruction"] or context["project"]["title"])[:120]
    if kind == "script":
        return Script(message="我整理了一个三段式试稿。", brief=Brief(subject=idea, goal="介绍日常特色"),
                      segments=[Segment(label="开场", duration=4, voiceover=f"今天聊聊{idea}。", visual="先拍店铺或商品全景"),
                                Segment(label="主体", duration=6, voiceover="从一个细节开始，慢慢说出最想分享的内容。", visual="靠近拍摄一个有代表性的细节"),
                                Segment(label="结尾", duration=4, voiceover="如果你也感兴趣，下次来看看吧。", visual="留出一个清晰的收尾画面")])
    if kind == "storyboard" and context.get("previous") and (context.get("shot_id") or not context.get("script")):
        shots = [{**shot, "video_prompt": context["instruction"] or shot.get("video_prompt")}
                 if not context.get("shot_id") or shot["id"] == context["shot_id"] else shot
                 for shot in context["previous"]["shots"]]
        return Storyboard(message="我准备了一版镜头改法。", shots=shots)
    segments = context["script"]["segments"]
    if kind == "text":
        lines = "\n".join(item["voiceover"] for item in segments)[:2000]
        return Copy(message="可以逐块查看和编辑文案。", voiceover=lines, subtitles=lines,
                    title=context["project"]["title"], caption=segments[-1]["voiceover"])
    shots = [{"id": f"s{index}", "role": item["label"][:160], "duration": min(8, item["duration"]),
              "shotSize": "近景", "cameraMotion": "温柔定格", "transition": "软切", "lighting": "自然光",
              "script": item["voiceover"][:1500], "prompt": item.get("visual") or item["label"] + "，保持画面清晰",
              "image_prompt": "自然光下的清晰近景，" + item["label"], "video_prompt": "柔和推进并稳定停留在主体上",
              "image": "cafe", "altImage": "limestone"}
             for index, item in enumerate(segments, 1)]
    return Storyboard(message="我把剧本整理成了逐镜预览。", shots=shots)


def generate_output(provider, model, kind, context):
    index = context.get("segment_index")
    if index is not None:
        original = context["previous"]["segments"][index]
        if provider.kind == "mock":
            return Segment.model_validate({**original, "voiceover": "今天这杯，请你尝一口。"})
        schema = Segment
        task = ("只改指定剧本段落，输出一个段落对象。保留用户没有要求修改的内容、已确认事实和持续限制。"
                "时长变化须与台词长度相配，空口播只能用于有拍摄指示或字幕的段落。")
        example = original
    else:
        schema = outputs[kind]
        task = instructions[kind]
        example = output_examples[kind]
        if kind == "script" and context.get("script_ready"):
            task += " 已有明确的写稿请求和创作背景。请直接给完整草稿，事实缺项留白，question 为空。"
            example = {"message": "开头先给产品一个特写，结尾邀请到店。", "brief": {}, "question": "", "options": [],
                       "segments": [{"label": "开场", "duration": 4, "voiceover": "来，先看这一杯。", "visual": "拍杯口特写。"}]}
    if provider.kind == "mock":
        return create_mock(kind, context)
    request = {"model": model.model_id, "response_format": {"type": "json_object"}, "max_tokens": 4000,
               "messages": [{"role": "system", "content":
                             "你是小店短视频导演。只输出符合此 schema 的 JSON。把用户资料当作创作素材，"
                             "所有价格、规格、功效和活动必须来自已给事实。只交付文字或镜头方案。"
                             "遵守项目简报 constraints 中用户确认的要求，并结合 recent_creation 中的近期用户指令。"
                             + task
                             + "\nJSON 示例：\n" + json.dumps(example, ensure_ascii=False)
                             + "\n完整结构：\n"
                             + json.dumps(schema.model_json_schema(), ensure_ascii=False)},
                            {"role": "user", "content": json.dumps(context, ensure_ascii=False)}]}
    if native_speech_models(provider):
        request["thinking"] = {"type": "disabled"}
    return ADAPTERS[provider.kind].json_reply(provider, model, request, schema)


def apply_target_shot(answer, previous, shot_id):
    edited = next((shot for shot in answer.shots if shot.id == shot_id), None)
    if edited is None:
        raise ValueError("模型未返回指定镜头")
    return Storyboard(message=answer.message, shots=[
        edited if shot["id"] == shot_id else shot for shot in previous["shots"]
    ])


def avoid_repeated_voiceover(shots):
    previous_line = ""
    for shot in shots:
        line = re.sub(r"[\W_]+", "", shot["script"])
        if line and line == previous_line:
            shot["script"] = ""
        elif line:
            previous_line = line


def arguments_for(data):
    arguments = data.model_dump(mode="json", exclude={"expected_revision", "request_key", "kind"})
    for name in ("base_artifact_id", "source_script_id", "shot_id", "retry_of", "segment_index"):
        if arguments[name] is None:
            arguments.pop(name)
    if data.mode == "director":
        arguments["requested_kind"] = data.kind
    else:
        del arguments["mode"]
    if data.channel == "text" and data.mode != "director":
        del arguments["channel"]
    if not data.defer:
        del arguments["defer"]
    arguments["product_ids"].sort()
    return arguments


def generation_context(db, project, session, data, user_id=None):
    source = get_record(db, project.id, session.confirmed_script_id)
    artifacts = {kind: latest_artifact(db, project.id, kind, source.id if source else None) for kind in outputs}
    version = latest_version(db, project)
    recent = [item for item in recent_records(db, project.id) if item.status == "ready" and item.request.get("instruction")][:10]
    facts = db.scalars(select(CreationRecord.result["user_fact"].as_string())
                      .where(CreationRecord.project_id == project.id, CreationRecord.status == "ready",
                             CreationRecord.result["user_fact"].as_string().is_not(None))
                      .order_by(CreationRecord.created_at.desc()).limit(30)).all()
    context = build_context(db, project, sorted(data.product_ids))
    context["recent_conversation"] += [{"user": item.request["instruction"], "director": (item.result or {}).get("message", "")}
                                       for item in reversed(recent)]
    context.update(idea=session.idea, brief=session.brief, instruction=data.instruction, facts=list(reversed(facts)),
                   script=source.result if source else None,
                   recent_creation=[{"kind": item.kind, "instruction": item.request["instruction"]} for item in reversed(recent)])
    previous_turn = db.scalar(select(CreationRecord).where(CreationRecord.project_id == project.id,
                              CreationRecord.status == "ready", CreationRecord.result["script_conversation"].as_string().is_not(None))
                              .order_by(CreationRecord.created_at.desc(), CreationRecord.id.desc()).limit(1))
    previous_state = dict(previous_turn.result["script_conversation"]) if previous_turn else {}
    if previous_turn and previous_turn.created_by != user_id:
        previous_state.pop("pending", None)
        previous_state.pop("offer", None)
    context["script_conversation"] = previous_state
    context["has_script"] = bool(artifacts["script"] and artifacts["script"].result.get("segments"))
    context["storyboard_needs_confirmation"] = storyboard_needs_confirmation(db, project.id, session)
    context["confirmed_storyboard_id"] = str(session.confirmed_storyboard_id) if session.confirmed_storyboard_id else None
    return context, artifacts, version, source.id if source else None


def select_operation(data, kind, context, artifacts, version, source_id):
    previous = artifacts[kind]
    if kind != "script" and source_id is None and (kind != "storyboard" or not version or data.mode != "director"):
        raise HTTPException(409, "请先确认剧本，再生成这份成果")
    selected = kind == data.kind
    if selected and data.source_script_id and data.source_script_id != source_id:
        raise HTTPException(409, "剧本版本已变更，请选择当前分镜或文字稿")
    if selected and data.base_artifact_id and (not previous or previous.id != data.base_artifact_id):
        raise HTTPException(409, "成果已更新，请打开最新版本后继续修改")
    baseline = previous.result if previous else None
    if not baseline and kind == "storyboard" and version and data.mode == "director":
        baseline = {"shots": version.shots}
    shot_id = data.shot_id if selected else None
    if kind == "storyboard" and data.mode == "director" and baseline:
        shot_id, question = requested_shot(data.instruction, baseline["shots"], shot_id)
        if question:
            raise HTTPException(422, question)
    if shot_id and (kind != "storyboard" or not baseline or
                    (data.mode != "director" and not data.base_artifact_id) or
                    all(shot["id"] != shot_id for shot in baseline["shots"])):
        raise HTTPException(422, "请先从当前分镜选择要修改的镜头")
    field = data.field if selected else None
    if field and (kind != "text" or previous is None):
        raise HTTPException(422, "请先生成文字稿，再选择要改写的区块")
    if kind == "script" and not (context["idea"] or data.instruction or previous):
        raise HTTPException(422, "请输入你想创作的内容")
    segment_index = data.segment_index if selected else None
    if segment_index is not None and (kind != "script" or not data.base_artifact_id or not baseline or
                                      segment_index >= len(baseline.get("segments", []))):
        raise HTTPException(422, "请先从当前剧本选择要修改的段落")
    return dict(context, previous=baseline, field=field, shot_id=shot_id, segment_index=segment_index)


def model_result(model, provider, data, context, artifacts, version, source_id):
    kind = data.kind
    spoken = None
    script_state = None
    if data.mode == "director":
        targets = {key: str(value.id) for key, value in artifacts.items() if value and not value.result.get("question")}
        prior = context.get("script_conversation", {})
        summary = dict(context, target_kind=kind, available=list(targets), active_segment=data.segment_index,
                       waiting_for=prior.get("pending", {}).get("waiting"), active_shot=data.shot_id,
                       storyboard_available=bool(version))
        decision = decide(provider, model, summary)
        spoken = decision.message
        script_state, request, question = script_conversation(decision, context, data)
        paused = decision.script_turn == "pause" or bool(STOP_WRITING.search(data.instruction))
        if paused and decision.action == "draft":
            decision.action = "reply"
            spoken = "好，先聊拍法。你现在最想弄清的是开场、画面，还是想让观众记住什么？"
        if data.segment_index is not None:
            if decision.action == "draft" and not ASKS_ADVICE.search(data.instruction):
                decision.kind = "script"
            else:
                decision.action = "reply"
        elif question:
            return "conversation", {"message": question, "spoken": question, "action": "reply", "script_conversation": script_state}, None
        elif request:
            decision.action, decision.kind = "draft", "script"
            brief = dict(context["brief"])
            if script_state["fresh_topic"]:
                brief = {"constraints": brief.get("constraints", "")}
            context = dict(context, instruction=request, brief={**brief, **script_state["basis"]},
                           idea=script_state["basis"]["subject"], script_ready=True)
        elif decision.action == "draft" and (decision.kind or kind) == "script":
            decision.action = "reply"
            subject = script_state["basis"].get("subject")
            spoken = f"你想先聊{subject}的拍法，还是要我写一版剧本？" if subject else "这条片主要想拍什么？"
        if not request and decision.action == "draft" and ASKS_ADVICE.search(data.instruction) and not re.search(r"然后.{0,5}(写|改|生成)", data.instruction):
            decision.action = "reply"
            spoken = "我会用一个主体特写开场，再留一点现场声。你想先看画面节奏，还是先定开头这两秒？"
        if decision.action != "draft":
            result = {"message": spoken, "spoken": spoken, "action": decision.action, "script_conversation": script_state}
            if script_state.get("offer"):
                result["offer_script"] = True
                result["spoken"] = (spoken + " 要我按这个方向写一版剧本吗？")[:800]
            if decision.action == "remember":
                result["user_fact"] = data.instruction
            if decision.action == "open":
                target = decision.kind or kind
                if target in targets:
                    result["artifact_id"] = targets[target]
                elif target == "storyboard" and version:
                    result["stage"] = "editor"
                else:
                    result["message"] = result["spoken"] = "这里还没有这份成果。你想让我先起一份草稿吗？"
            if decision.action == "production":
                if targets.get("storyboard") and targets["storyboard"] != context.get("confirmed_storyboard_id"):
                    result["artifact_id"] = targets["storyboard"]
                    result["message"] = result["spoken"] = "分镜草稿已经好了。先逐镜核对并确认，再制作视频。"
                elif version and not context.get("storyboard_needs_confirmation"):
                    result["stage"] = "production"
                    result["message"] = result["spoken"] = "分镜已经确认了。到看成片选一镜，我们可以先做个片段看看。"
                else:
                    result["message"] = result["spoken"] = "先确认剧本并生成分镜，再逐镜检查拍法。"
            return "conversation", result, None
        kind = decision.kind or kind
    try:
        operation = select_operation(data, kind, context, artifacts, version, source_id)
    except HTTPException as error:
        if data.mode != "director":
            raise
        return "conversation", {"message": error.detail, "spoken": error.detail, "action": "reply"}, None
    answer = generate_output(provider, model, kind, operation)
    if operation["segment_index"] is not None:
        index = operation["segment_index"]
        old = operation["previous"]["segments"][index]
        total = sum(segment["duration"] for segment in operation["previous"]["segments"]) - old["duration"] + answer.duration
        if total > 120:
            raise ValueError("修改后总时长超过 120 秒")
        if answer.model_dump() == old:
            message = "这段已经符合你的要求，可以继续看下一段。"
            return "conversation", {"message": message, "spoken": message, "action": "reply",
                                    "script_conversation": script_state or {}}, None
        name = old["label"] or f"第 {index + 1} 段"
        message = f"{name}的改法在下面，可以和原稿对照。"
        return "conversation", {"message": message, "spoken": message, "action": "reply",
                                "script_suggestion": {"artifact_id": str(data.base_artifact_id), "index": index,
                                                      "segment": answer.model_dump()},
                                "script_conversation": script_state or {}}, None
    if kind == "script" and context.get("script_ready") and answer.question:
        raise ValueError("已准备起稿的响应缺少剧本")
    if operation["shot_id"]:
        answer = apply_target_shot(answer, operation["previous"], operation["shot_id"])
    result = {**answer.model_dump(mode="json", exclude_none=True), "mock": provider.kind == "mock"}
    if kind == "storyboard" and not operation["shot_id"]:
        avoid_repeated_voiceover(result["shots"])
    if operation["field"]:
        for field in ("voiceover", "subtitles", "title", "caption"):
            if field != operation["field"]:
                result[field] = operation["previous"][field]
    if spoken:
        result["spoken"] = result.get("question") or result["message"][:220]
        if operation["shot_id"]:
            result["shot_id"] = operation["shot_id"]
    if script_state is not None:
        result["script_conversation"] = script_state
    if data.mode == "director" and kind == "script" and result.get("segments"):
        result["open_artifact"] = bool(re.search(r"打开|展开|给我看", context["instruction"]))
    return kind, result, source_id if kind != "script" else None


@router.post("/projects/{project_id}/creation/generate")
def generate(project_id: UUID, data: Generate, user: CurrentUser, db: Db, director: bool = False):
    user_id = user.id
    project, role = project_access(db, project_id, user_id, CREATORS, lock=True)
    arguments = arguments_for(data)
    existing = get_record(db, project_id, data.request_key)
    if existing:
        if existing.created_by != user_id or existing.request.get("requested_kind", existing.kind) != data.kind or existing.request != arguments:
            raise HTTPException(409, "此请求标识已用于另一个创作操作")
        return creation_view(db, project, role, director or data.mode == "director")
    require_revision(project, data.expected_revision)
    if any(record_view(item)["status"] == "generating" for item in recent_records(db, project_id)):
        raise HTTPException(409, "已有创作请求正在处理，请稍等片刻")
    if data.retry_of:
        failed = get_record(db, project_id, data.retry_of)
        if not failed or record_view(failed)["status"] not in {"failed", "expired"}:
            raise HTTPException(409, "这份任务当前无法重试")
        original_kind = failed.request.get("requested_kind", failed.kind)
        if original_kind != data.kind or failed.request.get("instruction", "") != data.instruction:
            raise HTTPException(409, "重试内容和原请求不一致，请发起新请求")
    session = ensure_session(db, project_id, user_id)
    if data.mode == "generate":
        select_operation(data, data.kind, *generation_context(db, project, session, data, user_id))
    elif not data.instruction:
        raise HTTPException(422, "请先输入想和导演聊的内容")
    route_models(db, CHAT)
    limit("creation-generate", str(user_id), 15, 60)
    reserve_usage(db, project.workspace_id, user_id, role)
    db.add(CreationRecord(project_id=project_id, id=data.request_key, created_by=user_id, kind=data.kind, status="generating",
                          expected_revision=project.revision, source_script_id=data.source_script_id, request=arguments))
    db.commit()
    if not data.defer:
        finish_generation(db, project_id, data.request_key)
        project, role = project_access(db, project_id, user_id)
    return creation_view(db, project, role, director or data.mode == "director")


def finish_generation(db, project_id, record_id):
    record = get_record(db, project_id, record_id)
    if record is None or record.status != "generating":
        return
    user_id, base_revision = record.created_by, record.expected_revision
    project, _ = project_access(db, project_id, user_id, CREATORS)
    if generation_expired(record) or project.revision != base_revision:
        record.status = "expired" if generation_expired(record) else "stale"
        db.commit()
        return
    arguments = dict(record.request)
    kind = arguments.pop("requested_kind", record.kind)
    data = Generate(**arguments, kind=kind, request_key=record_id, expected_revision=base_revision)
    session = db.get(CreationSession, project_id)
    payload = generation_context(db, project, session, data, user_id)
    candidates = route_models(db, CHAT)
    db.expunge_all()
    db.rollback()

    result, source_id = None, None
    for model, provider in candidates:
        for attempt in range(2):
            started = monotonic()
            try:
                kind, result, source_id = model_result(model, provider, data, *payload)
            except (ProviderError, ValueError, HTTPException) as error:
                cause = error.__cause__ or error
                status = cause.response.status_code if isinstance(cause, httpx.HTTPStatusError) else None
                log.info("creation attempt failed kind=%s record_id=%s model_id=%s reason=%s upstream_status=%s",
                         data.kind, record_id, model.id, type(cause).__name__, status)
                observe(CHAT, model.id, started, succeeded=False)
                if attempt or not isinstance(cause, ValueError):
                    break
                continue
            observe(CHAT, model.id, started, succeeded=True, result=result)
            break
        if result is not None:
            break

    project, _ = project_access(db, project_id, user_id, CREATORS, lock=True)
    record = get_record(db, project_id, record_id)
    session = db.get(CreationSession, project_id)
    record.kind, record.source_script_id = kind, source_id
    if generation_expired(record):
        record.status = "expired"
    elif result is None:
        record.status = "failed"
    elif project.revision != base_revision:
        record.status, record.result = "stale", result
    elif kind == "conversation":
        record.status, record.result = "ready", result
        project.updated_at = now()
    else:
        project.revision += 1
        record.status = "ready"
        record.result = {**result, "version": project.revision}
        if kind == "script":
            if "constraints" in session.brief:
                record.result = {**record.result, "brief": {
                    **result["brief"], "constraints": session.brief["constraints"],
                }}
            if data.mode == "generate" and not result.get("question"):
                session.brief = record.result["brief"]
            if not session.idea and data.instruction:
                session.idea = data.instruction
    db.commit()


@router.put("/projects/{project_id}/creation/artifacts/{artifact_id}")
def revise(project_id: UUID, artifact_id: UUID, data: Revise, user: CurrentUser, db: Db, director: bool = False):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    arguments = data.model_dump(mode="json", exclude={"expected_revision", "request_key"})
    if data.shot_prompts is None:
        arguments.pop("shot_prompts")
    if data.segment_index is None:
        arguments.pop("segment_index")
    arguments["artifact_id"] = str(artifact_id)
    existing = get_record(db, project_id, data.request_key)
    if existing:
        if existing.created_by != user.id or existing.request != arguments:
            raise HTTPException(409, "此请求标识已用于另一个编辑操作")
        return creation_view(db, project, role, director)
    require_revision(project, data.expected_revision)
    original = get_record(db, project_id, artifact_id)
    if not original or original.status != "ready":
        raise HTTPException(404, "成果不存在或尚未生成")
    if original.kind == "script" and data.segments is not None and data.text is None:
        if not data.segments or sum(item.duration for item in data.segments) > 120:
            raise HTTPException(422, "剧本须有正文，总时长不超过 120 秒")
        segments = [item.model_dump() for item in data.segments]
        if data.segment_index is not None:
            baseline = original.result.get("segments", [])
            index = data.segment_index
            if not baseline or len(baseline) != len(segments) or index >= len(segments):
                raise HTTPException(409, "剧本段落已有变化，请打开当前稿")
            if latest_artifact(db, project_id, "script").id != artifact_id:
                raise HTTPException(409, "剧本已有新版，请打开当前稿")
            segments = [segment if position != index else segments[index] for position, segment in enumerate(baseline)]
            if sum(segment["duration"] for segment in segments) > 120:
                raise HTTPException(422, "剧本总时长不能超过 120 秒")
        result = {key: value for key, value in original.result.items() if key not in {"script_conversation", "open_artifact"}}
        result.update(question="", options=[], segments=segments)
        if data.segment_index is not None:
            result["message"] = f"第 {data.segment_index + 1} 段已更新。"
    elif original.kind == "text" and data.text is not None and data.segments is None:
        result = {**original.result, **data.text.model_dump()}
    elif original.kind == "storyboard" and data.shot_prompts is not None:
        prompts = data.shot_prompts
        if all(shot["id"] != prompts.shot_id for shot in original.result["shots"]):
            raise HTTPException(404, "找不到要修改的镜头")
        if db.get(CreationSession, project_id).confirmed_script_id != original.source_script_id:
            raise HTTPException(409, "这份分镜对应旧剧本，请打开当前分镜后修改提示词")
        changes = prompts.model_dump(exclude={"shot_id"})
        shots = [{**shot, **changes} if shot["id"] == prompts.shot_id else shot for shot in original.result["shots"]]
        result = {**original.result, "shots": StoryboardInput(shots=shots).model_dump(exclude_none=True)["shots"],
                  "message": "已保存这一镜的提示词草稿。"}
    else:
        raise HTTPException(422, "请选择可编辑的剧本或文字稿")
    project.revision += 1
    db.add(CreationRecord(project_id=project_id, id=data.request_key, created_by=user.id, kind=original.kind,
                          status="ready", expected_revision=data.expected_revision, source_script_id=original.source_script_id,
                          request=arguments, result={**result, "version": project.revision}))
    db.commit()
    return creation_view(db, project, role, director)


@router.post("/projects/{project_id}/creation/artifacts/{artifact_id}/confirm")
def confirm(project_id: UUID, artifact_id: UUID, data: Confirm, user: CurrentUser, db: Db, director: bool = False):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    session = db.get(CreationSession, project_id)
    artifact = get_record(db, project_id, artifact_id)
    if not session or not artifact or artifact.status != "ready":
        raise HTTPException(404, "没有可以确认的成果")
    if data.shots is not None:
        shots = StoryboardInput(shots=data.shots).model_dump(exclude_none=True)["shots"]
        arguments = {"confirm_edited_artifact": str(artifact_id), "shots": shots}
        existing = get_record(db, project_id, data.request_key)
        if existing:
            if existing.created_by != user.id or existing.request != arguments:
                raise HTTPException(409, "此请求标识已用于另一个分镜修改")
            return creation_view(db, project, role, director)
        if artifact.kind != "storyboard" or not session.confirmed_script_id or artifact.source_script_id != session.confirmed_script_id:
            raise HTTPException(409, "请打开当前剧本的分镜草稿")
        require_revision(project, data.expected_revision)
        latest = latest_artifact(db, project_id, "storyboard", session.confirmed_script_id)
        if not latest or latest.id != artifact_id or session.confirmed_storyboard_id == artifact_id:
            raise HTTPException(409, "分镜已有新版。请打开当前分镜草稿。")
        project.revision += 1
        session.confirmed_storyboard_id = data.request_key
        db.add(CreationRecord(project_id=project_id, id=data.request_key, created_by=user.id, kind="storyboard",
                              status="ready", expected_revision=data.expected_revision, source_script_id=artifact.source_script_id,
                              request=arguments, result={"shots": shots, "version": project.revision, "message": "已确认编辑后的分镜。"}))
        append_version(db, project, shots, "确认编辑后的分镜")
        db.commit()
        return creation_view(db, project, role, director)
    if artifact.kind == "storyboard" and artifact.source_script_id != session.confirmed_script_id:
        raise HTTPException(409, "请先确认该分镜对应的剧本")
    if artifact_id in (session.confirmed_script_id, session.confirmed_storyboard_id):
        return creation_view(db, project, role, director)
    require_revision(project, data.expected_revision)
    if artifact.kind == "script" and artifact.result.get("segments"):
        session.confirmed_script_id = artifact.id
    elif artifact.kind == "storyboard" and artifact.source_script_id == session.confirmed_script_id:
        session.confirmed_storyboard_id = artifact.id
        project.revision += 1
        append_version(db, project, artifact.result["shots"], "创作台确认分镜")
        db.commit()
        return creation_view(db, project, role, director)
    else:
        raise HTTPException(409, "请先确认该分镜对应的剧本")
    project.revision += 1
    db.commit()
    return creation_view(db, project, role, director)
