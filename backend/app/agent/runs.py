from time import monotonic
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from ..telemetry import observe
from ..catalog import Notes, Short
from ..models import AgentRun, AgentToolCall, ProjectBrief, now
from ..project_store import CREATORS, EDITORS, append_version, latest_version, project_access, require_revision
from ..providers import ProviderError, route_models
from ..security import CurrentUser, Db, limit
from .context import build_context
from .orchestrator import CHAT, reserve_usage
from .planner import PLANNER_PROMPT_VERSION, propose

router = APIRouter(prefix="/projects/{project_id}", tags=["agent"])
Revision = Annotated[int, Field(ge=1)]


class BriefInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: Revision
    goal: Short = ""
    platform: Short = ""
    tone: Short = ""
    avoid: Notes = Field(default_factory=list)


class RunInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_key: UUID
    expected_revision: Revision
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    product_ids: Annotated[set[UUID], Field(max_length=4)] = Field(default_factory=set)
    reference_ids: Annotated[set[UUID], Field(max_length=3)] = Field(default_factory=set)


def run_view(run):
    return {"id": run.id, "status": run.status, "expected_revision": run.expected_revision,
            "result_revision": run.applied_revision, "plan": run.plan, "error_code": run.error_code,
            "prompt_version": run.prompt_version, "model_id": run.model_id, "created_at": run.created_at}


def find_run(db, project_id, run_id, user_id, lock=False):
    query = select(AgentRun).where(AgentRun.id == run_id, AgentRun.project_id == project_id,
                                   AgentRun.user_id == user_id)
    run = db.scalar(query.with_for_update() if lock else query)
    if not run:
        raise HTTPException(404, "方案不存在")
    return run


@router.get("/brief")
def get_brief(project_id: UUID, user: CurrentUser, db: Db):
    project, _ = project_access(db, project_id, user.id)
    brief = db.get(ProjectBrief, project_id)
    return {"revision": project.revision, "brief": brief.details if brief else {}}


@router.put("/brief")
def save_brief(project_id: UUID, data: BriefInput, user: CurrentUser, db: Db):
    project, _ = project_access(db, project_id, user.id, EDITORS, lock=True)
    require_revision(project, data.expected_revision)
    details = data.model_dump(exclude={"expected_revision"})
    brief = db.get(ProjectBrief, project_id)
    if brief is None or details != brief.details:
        db.execute(insert(ProjectBrief).values(project_id=project_id, details=details)
                   .on_conflict_do_update(index_elements=[ProjectBrief.project_id], set_={"details": details}))
        project.revision += 1
    result = {"revision": project.revision, "brief": details}
    db.commit()
    return result


@router.get("/agent/runs")
def list_runs(project_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id, CREATORS)
    runs = db.scalars(select(AgentRun).where(AgentRun.project_id == project_id, AgentRun.user_id == user.id)
                     .order_by(AgentRun.created_at.desc(), AgentRun.id).limit(10))
    return [run_view(run) for run in runs]


@router.get("/agent/runs/{run_id}")
def get_run(project_id: UUID, run_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id, CREATORS)
    return run_view(find_run(db, project_id, run_id, user.id))


@router.post("/agent/runs", status_code=201)
def create_run(project_id: UUID, data: RunInput, user: CurrentUser, db: Db):
    user_id = user.id
    project, role = project_access(db, project_id, user_id, CREATORS, lock=True)
    product_ids = sorted(data.product_ids)
    reference_ids = sorted(data.reference_ids)
    arguments = {"text": data.text, "product_ids": [str(item) for item in product_ids]}
    if reference_ids:
        arguments["reference_ids"] = [str(item) for item in reference_ids]
    existing = db.scalar(select(AgentRun).where(AgentRun.project_id == project_id, AgentRun.user_id == user_id,
                                               AgentRun.request_key == data.request_key))
    if existing:
        if existing.input != arguments or existing.expected_revision != data.expected_revision:
            raise HTTPException(409, "请求标识已用于其他方案")
        return run_view(existing)

    require_revision(project, data.expected_revision)
    limit("agent-plan", str(user_id), 15, 60)
    context = build_context(db, project, product_ids, reference_ids)
    candidates = route_models(db, CHAT)
    reserve_usage(db, project.workspace_id, user_id, role)
    run_id = uuid4()
    db.add(AgentRun(id=run_id, project_id=project_id, user_id=user_id, request_key=data.request_key,
                    input=arguments, expected_revision=data.expected_revision, status="planning",
                    prompt_version=PLANNER_PROMPT_VERSION))
    db.flush()
    db.expunge_all()
    db.commit()

    plan = None
    error = "PLAN_INVALID"
    for model, provider in candidates:
        started_at = monotonic()
        try:
            proposal = propose(provider, model, context, data.text)
            shots = proposal.proposed_shots(context["shots"])
        except (ProviderError, ValueError):
            observe(CHAT, model.id, started_at, succeeded=False)
            continue
        observe(CHAT, model.id, started_at, succeeded=True, result=proposal)
        plan = {**proposal.model_dump(mode="json"), "proposed_shots": shots,
                "source_product_ids": arguments["product_ids"],
                "source_reference_ids": arguments.get("reference_ids", []), "mock": provider.kind == "mock"}
        error = None
        break

    project_access(db, project_id, user_id, CREATORS)
    run = find_run(db, project_id, run_id, user_id, lock=True)
    if run.status == "planning":
        run.model_id = model.id
        run.error_code = error
        run.plan = plan
        run.status = ("failed" if plan is None else
                      "needs_clarification" if plan["intent"] == "ask_question" else "awaiting_confirmation")
        run.updated_at = now()
    result = run_view(run)
    db.commit()
    return result


@router.post("/agent/runs/{run_id}/confirm")
def confirm_run(project_id: UUID, run_id: UUID, user: CurrentUser, db: Db):
    project, _ = project_access(db, project_id, user.id, CREATORS, lock=True)
    run = find_run(db, project_id, run_id, user.id, lock=True)
    if run.status == "succeeded":
        return run_view(run)
    if run.status != "awaiting_confirmation":
        raise HTTPException(409, "当前方案无法确认")
    if project.revision != run.expected_revision:
        raise HTTPException(409, "项目已更新，请重新规划分镜")
    proposed = run.plan["proposed_shots"]
    baseline = latest_version(db, project)
    if baseline is None or proposed != baseline.shots:
        project.revision += 1
        append_version(db, project, proposed, "已确认的导演方案")
    run.status = "succeeded"
    run.applied_revision = project.revision
    run.updated_at = now()
    db.add(AgentToolCall(run_id=run.id, sequence=1, tool_name="apply_storyboard", status="succeeded",
                         output_summary={"revision": project.revision, "shot_count": len(proposed)}))
    result = run_view(run)
    db.commit()
    return result


@router.post("/agent/runs/{run_id}/cancel")
def cancel_run(project_id: UUID, run_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id, CREATORS, lock=True)
    run = find_run(db, project_id, run_id, user.id, lock=True)
    if run.status not in {"planning", "awaiting_confirmation", "needs_clarification", "cancelled"}:
        raise HTTPException(409, "当前方案无法取消")
    run.status = "cancelled"
    run.updated_at = now()
    result = run_view(run)
    db.commit()
    return result
