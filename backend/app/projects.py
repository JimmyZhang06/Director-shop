from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from .agent.orchestrator import run_chat
from .models import Project, ProjectHistoryRemoval
from .project_store import (
    CREATORS, EDITORS, append_version, latest_version, project_access,
    project_detail, project_info, project_progress, require_revision,
)
from .security import CurrentUser, Db
from .storyboards import StoryboardInput
from .workspaces import membership

router = APIRouter(tags=["projects"])
Revision = Annotated[int, Field(ge=1)]


class ProjectInput(StoryboardInput):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    preset: Literal["cafe", "florist", "boutique"]


class SaveInput(StoryboardInput):
    expected_revision: Revision


class TurnInput(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    request_key: UUID
    expected_revision: Revision


@router.get("/workspaces/{workspace_id}/projects")
def list_projects(workspace_id: UUID, user: CurrentUser, db: Db, history: bool = False):
    membership(db, workspace_id, user.id)
    query = select(Project).where(Project.workspace_id == workspace_id)
    if history:
        removed = select(ProjectHistoryRemoval.project_id).where(
            ProjectHistoryRemoval.user_id == user.id, ProjectHistoryRemoval.project_id == Project.id,
        ).exists()
        query = query.where(~removed)
    projects = list(db.scalars(query.order_by(Project.updated_at.desc().nulls_last(), Project.title, Project.id)))
    if not history:
        return [project_info(project) for project in projects]
    progress = project_progress(db, projects)
    return [{**project_info(project), "progress": progress[project.id]} for project in projects]


@router.post("/workspaces/{workspace_id}/projects", status_code=201)
def create_project(workspace_id: UUID, data: ProjectInput, user: CurrentUser, db: Db):
    role = membership(db, workspace_id, user.id).role
    if role not in CREATORS:
        raise HTTPException(403, "没有创建项目的权限")
    project = Project(workspace_id=workspace_id, title=data.title, preset=data.preset, revision=1)
    db.add(project)
    db.flush()
    append_version(db, project, data.model_dump(exclude_none=True)["shots"], "初版分镜")
    db.flush()
    detail = project_detail(db, project, role)
    db.commit()
    return detail


@router.get("/projects/{project_id}")
def get_project(project_id: UUID, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id)
    return project_detail(db, project, role)


@router.delete("/projects/{project_id}/history", status_code=204)
def remove_project_history(project_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id)
    db.execute(insert(ProjectHistoryRemoval).values(user_id=user.id, project_id=project_id).on_conflict_do_nothing())
    db.commit()


@router.put("/projects/{project_id}/history", status_code=204)
def restore_project_history(project_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id)
    db.execute(delete(ProjectHistoryRemoval).where(
        ProjectHistoryRemoval.user_id == user.id, ProjectHistoryRemoval.project_id == project_id,
    ))
    db.commit()


@router.put("/projects/{project_id}/storyboard")
def save_storyboard(project_id: UUID, data: SaveInput, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, EDITORS, lock=True)
    require_revision(project, data.expected_revision)
    shots = data.model_dump(exclude_none=True)["shots"]
    baseline = latest_version(db, project)
    if baseline is None or shots != baseline.shots:
        project.revision += 1
        append_version(db, project, shots, "手动保存")
        db.flush()
    detail = project_detail(db, project, role)
    db.commit()
    return detail


@router.post("/projects/{project_id}/chat")
def chat(project_id: UUID, data: TurnInput, user: CurrentUser, db: Db, request: Request):
    return run_chat(db, project_id, data, user.id, request.state.request_id)
