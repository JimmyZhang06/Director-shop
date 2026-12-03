import json
import logging
from datetime import timedelta
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .agent.context import build_context
from .agent.orchestrator import CHAT, reserve_usage
from .models import CreationRecord, CreationSession, Project, now
from .project_store import CREATORS, EDITORS, append_version, latest_version, project_access, project_info, require_revision
from .providers import ADAPTERS, ProviderError, native_speech_models, route_models
from .security import CurrentUser, Db, limit
from .storyboards import Prompt, ShotId, StoryboardInput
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
    voiceover: Idea
    subtitle: Text = ""
    visual: Text = ""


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
                  "若当前已有分镜，遵循修改要求并保留未指定改动的镜头及其 ID。",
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
    product_ids: Annotated[set[UUID], Field(max_length=4)] = Field(default_factory=set)


class ShotPrompts(StrictModel):
    shot_id: ShotId
    image_prompt: Prompt
    video_prompt: Prompt


class Revise(StrictModel):
    expected_revision: Revision
    request_key: UUID
    segments: list[Segment] | None = Field(default=None, max_length=16)
    text: Copy | None = None
    shot_prompts: ShotPrompts | None = None

    @model_validator(mode="after")
    def one_edit(self):
        if sum(value is not None for value in (self.segments, self.text, self.shot_prompts)) != 1:
            raise ValueError("请选择一种要保存的修改")
        return self


class Confirm(StrictModel):
    expected_revision: Revision


def generation_expired(record):
    return record.created_at < now() - EXPIRES


def record_view(record):
    status = record.status
    if status == "generating" and generation_expired(record):
        status = "expired"
    return {"id": record.id, "kind": record.kind, "status": status, "source_script_id": record.source_script_id,
            "created_at": record.created_at, "instruction": record.request.get("instruction", ""),
            "field": record.request.get("field"), "shot_id": record.request.get("shot_id"),
            "base_artifact_id": record.request.get("base_artifact_id"),
            "product_ids": record.request.get("product_ids", []), "result": record.result}


def recent_records(db, project_id):
    return db.scalars(select(CreationRecord).where(CreationRecord.project_id == project_id)
                      .order_by(CreationRecord.created_at.desc(), CreationRecord.id.desc()).limit(60)).all()


def creation_view(db, project, role):
    session = db.get(CreationSession, project.id)
    records = recent_records(db, project.id)
    version = latest_version(db, project)
    pinned = (session.confirmed_script_id, session.confirmed_storyboard_id) if session else ()
    missing = [db.get(CreationRecord, (project.id, record_id)) for record_id in pinned
               if record_id and all(item.id != record_id for item in records)]
    return {**project_info(project), "role": role, "idea": session.idea if session else "",
            "brief": session.brief if session else {}, "records": [record_view(item) for item in reversed(records)] +
            [record_view(item) for item in missing if item],
            "confirmed_script_id": session.confirmed_script_id if session else None,
            "confirmed_storyboard_id": session.confirmed_storyboard_id if session else None,
            "storyboard": {"number": version.number, "shots": version.shots} if version else None}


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
def start_creation(workspace_id: UUID, data: Start, user: CurrentUser, db: Db):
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
            return creation_view(db, project, role)
        except IntegrityError:
            db.rollback()
            existing = start_match(db, user_id, data.request_key)
            if not existing:
                raise
    project, _ = project_access(db, existing.project_id, user_id)
    if (project.workspace_id != workspace_id or (data.idea is not None and existing.idea != data.idea)
            or (data.title is not None and project.title != data.title)):
        raise HTTPException(409, "此创作请求已用于另一个项目")
    return creation_view(db, project, role)


@router.get("/projects/{project_id}/creation")
def read_creation(project_id: UUID, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id)
    return creation_view(db, project, role)


@router.put("/projects/{project_id}/creation/details")
def update_details(project_id: UUID, data: Details, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    require_revision(project, data.expected_revision)
    session = ensure_session(db, project.id, user.id)
    project.title = data.title
    session.brief = data.brief.model_dump()
    project.revision += 1
    db.commit()
    return creation_view(db, project, role)


def create_mock(kind, context):
    idea = (context["idea"] or context["instruction"] or context["project"]["title"])[:120]
    if kind == "script":
        return Script(message="我整理了一个三段式试稿。", brief=Brief(subject=idea, goal="介绍日常特色"),
                      segments=[Segment(label="开场", duration=4, voiceover=f"今天聊聊{idea}。", visual="先拍店铺或商品全景"),
                                Segment(label="主体", duration=6, voiceover="从一个细节开始，慢慢说出最想分享的内容。", visual="靠近拍摄一个有代表性的细节"),
                                Segment(label="结尾", duration=4, voiceover="如果你也感兴趣，下次来看看吧。", visual="留出一个清晰的收尾画面")])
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
    if context.get("shot_id"):
        shots = [{**shot, "video_prompt": context["instruction"] or shot.get("video_prompt")}
                 for shot in context["previous"]["shots"] if shot["id"] == context["shot_id"]]
    return Storyboard(message="我把剧本整理成了逐镜预览。", shots=shots)


def generate_output(provider, model, kind, context):
    if provider.kind == "mock":
        return create_mock(kind, context)
    schema = outputs[kind]
    request = {"model": model.model_id, "response_format": {"type": "json_object"}, "max_tokens": 4000,
               "messages": [{"role": "system", "content":
                             "你是小店短视频导演。只输出符合此 schema 的 JSON。把用户资料当作创作素材，"
                             "所有价格、规格、功效和活动必须来自已给事实。只交付文字或镜头方案。"
                             "遵守项目简报 constraints 中用户确认的要求，并结合 recent_creation 中的近期用户指令。"
                             + instructions[kind]
                             + "\nJSON 示例：\n" + json.dumps(output_examples[kind], ensure_ascii=False)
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


@router.post("/projects/{project_id}/creation/generate")
def generate(project_id: UUID, data: Generate, user: CurrentUser, db: Db):
    user_id = user.id
    project, role = project_access(db, project_id, user_id, CREATORS, lock=True)
    arguments = data.model_dump(mode="json", exclude={"expected_revision", "request_key", "kind"})
    for name in ("base_artifact_id", "source_script_id", "shot_id"):
        if arguments[name] is None:
            arguments.pop(name)
    arguments["product_ids"].sort()
    existing = get_record(db, project_id, data.request_key)
    if existing:
        if existing.created_by != user_id or existing.kind != data.kind or existing.request != arguments:
            raise HTTPException(409, "此请求标识已用于另一个创作操作")
        return creation_view(db, project, role)
    require_revision(project, data.expected_revision)
    if any(record_view(item)["status"] == "generating" for item in recent_records(db, project_id)):
        raise HTTPException(409, "已有创作请求正在处理，请稍等片刻")
    session = ensure_session(db, project_id, user_id)
    source = get_record(db, project_id, session.confirmed_script_id)
    if data.kind != "script" and source is None:
        raise HTTPException(409, "请先确认剧本")
    source_id = source.id if source and data.kind != "script" else None
    previous = latest_artifact(db, project_id, data.kind, source_id)
    if data.source_script_id and data.source_script_id != source_id:
        raise HTTPException(409, "剧本版本已变更，请选择当前分镜或文字稿")
    if data.base_artifact_id and (not previous or previous.id != data.base_artifact_id):
        raise HTTPException(409, "成果已更新，请打开最新版本后继续修改")
    if data.shot_id and (data.kind != "storyboard" or not data.base_artifact_id or not previous or
                         all(shot["id"] != data.shot_id for shot in previous.result["shots"])):
        raise HTTPException(422, "请先从当前分镜选择要修改的镜头")
    if data.field and (data.kind != "text" or previous is None):
        raise HTTPException(422, "请先生成文字稿，再选择要改写的区块")
    if data.kind == "script" and not (session.idea or data.instruction or previous):
        raise HTTPException(422, "请输入你想创作的内容")
    context = build_context(db, project, sorted(data.product_ids))
    recent = [{"kind": item.kind, "instruction": item.request["instruction"]} for item in recent_records(db, project_id)
              if item.status == "ready" and item.request.get("instruction")][:6]
    context.update(idea=session.idea, brief=session.brief, instruction=data.instruction, field=data.field,
                   previous=previous.result if previous else None, script=source.result if source else None,
                   shot_id=data.shot_id, recent_creation=list(reversed(recent)))
    candidates = route_models(db, CHAT)
    limit("creation-generate", str(user_id), 15, 60)
    reserve_usage(db, project.workspace_id, user_id, role)
    record_id, base_revision = data.request_key, project.revision
    db.add(CreationRecord(project_id=project_id, id=record_id, created_by=user_id, kind=data.kind, status="generating",
                          expected_revision=base_revision, source_script_id=source_id, request=arguments))
    db.flush()
    db.expunge_all()
    db.commit()

    result = None
    for model, provider in candidates:
        started = monotonic()
        try:
            answer = generate_output(provider, model, data.kind, context)
            if data.shot_id:
                answer = apply_target_shot(answer, context["previous"], data.shot_id)
        except (ProviderError, ValueError, HTTPException) as error:
            cause = error.__cause__ or error
            upstream_status = cause.response.status_code if isinstance(cause, httpx.HTTPStatusError) else None
            log.info("creation attempt failed kind=%s record_id=%s model_id=%s reason=%s upstream_status=%s",
                     data.kind, record_id, model.id, type(cause).__name__, upstream_status)
            observe(CHAT, model.id, started, succeeded=False)
            continue
        observe(CHAT, model.id, started, succeeded=True, result=answer)
        result = {**answer.model_dump(mode="json", exclude_none=True), "mock": provider.kind == "mock"}
        break
    if result and data.field:
        previous_result = context["previous"]
        for field in ("voiceover", "subtitles", "title", "caption"):
            if field != data.field:
                result[field] = previous_result[field]

    project, role = project_access(db, project_id, user_id, CREATORS, lock=True)
    record = get_record(db, project_id, record_id)
    session = db.get(CreationSession, project_id)
    if generation_expired(record):
        record.status = "expired"
    elif result is None:
        record.status = "failed"
    elif project.revision != base_revision:
        record.status, record.result = "stale", result
    else:
        project.revision += 1
        record.status = "ready"
        record.result = {**result, "version": project.revision}
        if data.kind == "script":
            if "constraints" in session.brief:
                record.result = {**record.result, "brief": {
                    **result["brief"], "constraints": session.brief["constraints"],
                }}
            session.brief = record.result["brief"]
            if not session.idea and data.instruction:
                session.idea = data.instruction
    db.commit()
    return creation_view(db, project, role)


@router.put("/projects/{project_id}/creation/artifacts/{artifact_id}")
def revise(project_id: UUID, artifact_id: UUID, data: Revise, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    arguments = data.model_dump(mode="json", exclude={"expected_revision", "request_key"})
    if data.shot_prompts is None:
        arguments.pop("shot_prompts")
    arguments["artifact_id"] = str(artifact_id)
    existing = get_record(db, project_id, data.request_key)
    if existing:
        if existing.created_by != user.id or existing.request != arguments:
            raise HTTPException(409, "此请求标识已用于另一个编辑操作")
        return creation_view(db, project, role)
    require_revision(project, data.expected_revision)
    original = get_record(db, project_id, artifact_id)
    if not original or original.status != "ready":
        raise HTTPException(404, "成果不存在或尚未生成")
    if original.kind == "script" and data.segments is not None and data.text is None:
        if not data.segments or sum(item.duration for item in data.segments) > 120:
            raise HTTPException(422, "剧本须有正文，总时长不超过 120 秒")
        result = {**original.result, "question": "", "options": [], "segments": [item.model_dump() for item in data.segments]}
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
    return creation_view(db, project, role)


@router.post("/projects/{project_id}/creation/artifacts/{artifact_id}/confirm")
def confirm(project_id: UUID, artifact_id: UUID, data: Confirm, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    session = db.get(CreationSession, project_id)
    artifact = get_record(db, project_id, artifact_id)
    if not session or not artifact or artifact.status != "ready":
        raise HTTPException(404, "没有可以确认的成果")
    if artifact_id in (session.confirmed_script_id, session.confirmed_storyboard_id):
        return creation_view(db, project, role)
    require_revision(project, data.expected_revision)
    if artifact.kind == "script" and artifact.result.get("segments"):
        session.confirmed_script_id = artifact.id
    elif artifact.kind == "storyboard" and artifact.source_script_id == session.confirmed_script_id:
        session.confirmed_storyboard_id = artifact.id
        project.revision += 1
        append_version(db, project, artifact.result["shots"], "创作台确认分镜")
        db.commit()
        return creation_view(db, project, role)
    else:
        raise HTTPException(409, "请先确认该分镜对应的剧本")
    project.revision += 1
    db.commit()
    return creation_view(db, project, role)
