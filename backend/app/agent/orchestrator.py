from time import monotonic
import logging

from fastapi import HTTPException
from redis.exceptions import LockError, RedisError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from ..telemetry import observe
from ..models import AIAccessPolicy, ChatUsage, ConversationTurn, now
from ..project_store import CREATORS, append_version, latest_version, project_access, project_detail, require_revision
from ..providers import ADAPTERS, ProviderError, route_models
from ..security import limit, redis
from .prompts import PROMPT_VERSION
from .schemas import AgentPlan

CHAT = "llm.chat"
log = logging.getLogger("uvicorn.error")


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


def generate_turn(db, project_id, data, user_id, request_id):
    project, role = project_access(db, project_id, user_id, CREATORS)
    existing = db.scalar(select(ConversationTurn).where(
        ConversationTurn.project_id == project_id, ConversationTurn.request_key == data.request_key
    ))
    if existing:
        if existing.prompt != data.text:
            raise HTTPException(409, "请求标识已用于其他消息")
        log_event("replayed", request_id, project_id)
        return project_detail(db, project, role)
    require_revision(project, data.expected_revision)
    storyboard = latest_version(db, project)
    if storyboard is None:
        raise HTTPException(409, "请先在创作台生成并确认分镜")
    shots = storyboard.shots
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
        started_at = monotonic()
        try:
            answer = ADAPTERS[provider.kind].chat(provider, model, messages, shots)
            plan = AgentPlan.from_reply(answer)
            updated = plan.apply(shots)
        except (ProviderError, ValueError) as exc:
            observe(CHAT, model.id, started_at, succeeded=False)
            log_event("candidate_failed", request_id, project_id,
                      model.id, detail=type(exc).__name__)
            continue
        observe(CHAT, model.id, started_at, succeeded=True, result=answer)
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
        prompt=data.text, reply=plan.message, mock=provider.kind == "mock",
        operations=plan.model_dump(exclude_none=True)["operations"],
    ))
    db.flush()
    detail = project_detail(db, project, role)
    db.commit()
    log_event("succeeded", request_id, project_id, model.id, detail=plan.intent)
    return detail


def log_event(event, request_id, project_id, model_id=None, detail=None):
    log.info("director_agent event=%s request_id=%s project_id=%s prompt_version=%s model_id=%s detail=%s",
             event, request_id, project_id, PROMPT_VERSION, model_id, detail)


def run_chat(db, project_id, data, user_id, request_id):
    project_access(db, project_id, user_id, CREATORS)
    limit("project-chat", str(user_id), 20, 60)
    lock = redis.lock(f"director:project-chat:{project_id}", timeout=180, blocking=False)
    try:
        if not lock.acquire():
            raise HTTPException(409, "此项目正在处理一条消息")
        try:
            return generate_turn(db, project_id, data, user_id, request_id)
        finally:
            try:
                lock.release()
            except (LockError, RedisError):
                log_event("unlock_failed", request_id, project_id)
    except RedisError as exc:
        raise HTTPException(503, "会话协调服务暂不可用") from exc
