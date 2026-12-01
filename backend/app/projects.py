from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from redis.exceptions import LockError, RedisError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from .models import AIAccessPolicy, ChatUsage, ConversationTurn, Project, StoryboardVersion, now
from .providers import ADAPTERS, ProviderError, route_models
from .security import CurrentUser, Db, limit, redis
from .storyboards import StoryboardInput
from .workspaces import membership

router = APIRouter(tags=["projects"])
CREATORS = {"workspace_owner", "workspace_admin", "creator"}
EDITORS = CREATORS | {"editor"}
Revision = Annotated[int, Field(ge=1)]
CHAT = "llm.chat"


class ProjectInput(StoryboardInput):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    preset: Literal["cafe", "florist", "boutique"]


class SaveInput(StoryboardInput):
    expected_revision: Revision


class TurnInput(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    request_key: UUID
    expected_revision: Revision


def project_info(project):
    return {"id": project.id, "workspace_id": project.workspace_id, "title": project.title,
            "preset": project.preset, "revision": project.revision}


def project_access(db, project_id, user_id, roles=None, lock=False):
    query = select(Project).where(Project.id == project_id)
    project = db.scalar(query.with_for_update() if lock else query)
    if project is None:
        raise HTTPException(404, "项目不存在")
    member = membership(db, project.workspace_id, user_id)
    if roles is not None and member.role not in roles:
        raise HTTPException(403, "没有修改项目的权限")
    return project, member.role


def latest_version(db, project):
    return db.scalar(select(StoryboardVersion).where(
        StoryboardVersion.project_id == project.id, StoryboardVersion.number <= project.revision
    ).order_by(StoryboardVersion.number.desc()).limit(1))


def require_revision(project, expected):
    if project.revision != expected:
        raise HTTPException(409, "项目已有更新。请重新打开云端项目后再试")


def append_version(db, project, shots, label):
    db.add(StoryboardVersion(project_id=project.id, number=project.revision, shots=shots, label=label))


def project_detail(db, project, role):
    versions = list(db.scalars(select(StoryboardVersion).where(
        StoryboardVersion.project_id == project.id, StoryboardVersion.number <= project.revision
    ).order_by(StoryboardVersion.number.desc()).limit(30)))
    turns = list(db.scalars(select(ConversationTurn).where(
        ConversationTurn.project_id == project.id, ConversationTurn.revision <= project.revision
    ).order_by(ConversationTurn.revision.desc()).limit(50)))
    return {
        **project_info(project), "role": role,
        "versions": [{"number": item.number, "label": item.label, "shots": item.shots} for item in reversed(versions)],
        "turns": [{"revision": item.revision, "prompt": item.prompt, "reply": item.reply,
                   "mock": item.mock, "operations": item.operations} for item in reversed(turns)],
    }


@router.get("/workspaces/{workspace_id}/projects")
def list_projects(workspace_id: UUID, user: CurrentUser, db: Db):
    membership(db, workspace_id, user.id)
    projects = db.scalars(select(Project).where(Project.workspace_id == workspace_id)
                          .order_by(Project.title, Project.id))
    return [project_info(project) for project in projects]


@router.post("/workspaces/{workspace_id}/projects", status_code=201)
def create_project(workspace_id: UUID, data: ProjectInput, user: CurrentUser, db: Db):
    role = membership(db, workspace_id, user.id).role
    if role not in CREATORS:
        raise HTTPException(403, "没有创建项目的权限")
    project = Project(workspace_id=workspace_id, title=data.title, preset=data.preset, revision=1)
    db.add(project)
    db.flush()
    append_version(db, project, data.model_dump()["shots"], "初版分镜")
    db.flush()
    detail = project_detail(db, project, role)
    db.commit()
    return detail


@router.get("/projects/{project_id}")
def get_project(project_id: UUID, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id)
    return project_detail(db, project, role)


@router.put("/projects/{project_id}/storyboard")
def save_storyboard(project_id: UUID, data: SaveInput, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    require_revision(project, data.expected_revision)
    shots = data.model_dump()["shots"]
    if shots != latest_version(db, project).shots:
        project.revision += 1
        append_version(db, project, shots, "手动保存")
        db.flush()
    detail = project_detail(db, project, role)
    db.commit()
    return detail


def reserve_usage(db, workspace_id, user_id, role):
    policy = db.get(AIAccessPolicy, (CHAT, role))
    if policy is None or policy.daily_limit == 0:
        raise HTTPException(403, "当前角色未启用 AI 对话")
    usage = ChatUsage.__table__
    reserved = db.scalar(
        insert(usage).values(workspace_id=workspace_id, user_id=user_id, day=now().date(), requests=1)
        .on_conflict_do_update(
            index_elements=list(usage.primary_key.columns), set_={"requests": usage.c.requests + 1},
            where=usage.c.requests < policy.daily_limit,
        ).returning(usage.c.requests)
    )
    if reserved is None:
        raise HTTPException(429, "已达到今日 AI 对话额度")


def generate_turn(db, project_id, data, user_id):
    project, role = project_access(db, project_id, user_id, CREATORS)
    existing = db.scalar(select(ConversationTurn).where(
        ConversationTurn.project_id == project_id, ConversationTurn.request_key == data.request_key
    ))
    if existing:
        if existing.prompt != data.text:
            raise HTTPException(409, "请求标识已用于其他消息")
        return project_detail(db, project, role)
    require_revision(project, data.expected_revision)
    shots = latest_version(db, project).shots
    history = db.scalars(select(ConversationTurn).where(
        ConversationTurn.project_id == project_id, ConversationTurn.revision <= project.revision
    ).order_by(ConversationTurn.revision.desc()).limit(8)).all()
    messages = []
    for turn in reversed(history):
        messages.extend([{"role": "user", "content": turn.prompt}, {"role": "assistant", "content": turn.reply}])
    messages.append({"role": "user", "content": data.text})
    candidates = route_models(db, CHAT)
    reserve_usage(db, project.workspace_id, user_id, role)
    db.expunge_all()
    db.commit()

    # Reservation counts attempted turns, including upstream failures.
    for model, provider in candidates:
        try:
            answer = ADAPTERS[provider.kind].chat(provider, model, messages, shots)
            updated = answer.apply(shots)
        except (ProviderError, ValueError):
            continue
        break
    else:
        raise HTTPException(502, "AI 服务暂时无法返回有效的分镜回复")

    project, role = project_access(db, project_id, user_id, CREATORS, lock=True)
    require_revision(project, data.expected_revision)
    project.revision += 1
    if updated != shots:
        append_version(db, project, updated, "AI 分镜修改")
    db.add(ConversationTurn(
        project_id=project.id, revision=project.revision, request_key=data.request_key,
        prompt=data.text, reply=answer.message, mock=provider.kind == "mock",
        operations=answer.model_dump(exclude_none=True)["operations"],
    ))
    db.flush()
    detail = project_detail(db, project, role)
    db.commit()
    return detail


@router.post("/projects/{project_id}/chat")
def chat(project_id: UUID, data: TurnInput, user: CurrentUser, db: Db):
    user_id = user.id
    project_access(db, project_id, user_id, CREATORS)
    limit("project-chat", str(user_id), 20, 60)
    lock = redis.lock(f"director:project-chat:{project_id}", timeout=180, blocking=False)
    try:
        if not lock.acquire():
            raise HTTPException(409, "此项目正在处理一条消息")
        try:
            return generate_turn(db, project_id, data, user_id)
        finally:
            try:
                lock.release()
            except (LockError, RedisError):
                pass
    except RedisError as exc:
        raise HTTPException(503, "会话协调服务暂不可用") from exc
