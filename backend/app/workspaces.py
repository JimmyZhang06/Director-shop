from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr, StringConstraints
from sqlalchemy import select

from .models import Membership, User, Workspace
from .quotas import daily_usage
from .security import CurrentUser, Db

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


class WorkspaceInput(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class MemberInput(BaseModel):
    email: EmailStr
    role: Literal["workspace_admin", "creator", "editor", "viewer"]


def membership(db, workspace_id, user_id):
    result = db.get(Membership, (workspace_id, user_id))
    if not result:
        raise HTTPException(404, "工作空间不存在")
    return result


def can_manage(db, workspace_id, user_id):
    # Serialize changes to the same workspace, including permission checks.
    db.scalar(select(Workspace).where(Workspace.id == workspace_id).with_for_update())
    actor = membership(db, workspace_id, user_id)
    if actor.role not in {"workspace_owner", "workspace_admin"}:
        raise HTTPException(403, "没有成员管理权限")
    return actor


@router.get("")
def list_workspaces(user: CurrentUser, db: Db):
    rows = db.execute(
        select(Workspace, Membership.role).join(Membership).where(Membership.user_id == user.id)
        .order_by(Workspace.name, Workspace.id)
    )
    return [{"id": workspace.id, "name": workspace.name, "role": role} for workspace, role in rows]


@router.post("", status_code=201)
def create_workspace(data: WorkspaceInput, user: CurrentUser, db: Db):
    workspace = Workspace(name=data.name)
    db.add(workspace)
    db.flush()
    db.add(Membership(workspace_id=workspace.id, user_id=user.id, role="workspace_owner"))
    db.commit()
    return {"id": workspace.id, "name": workspace.name, "role": "workspace_owner"}


@router.get("/{workspace_id}")
def get_workspace(workspace_id: UUID, user: CurrentUser, db: Db):
    member = membership(db, workspace_id, user.id)
    workspace = db.get(Workspace, workspace_id)
    return {"id": workspace.id, "name": workspace.name, "role": member.role}


@router.get("/{workspace_id}/usage")
def get_usage(workspace_id: UUID, user: CurrentUser, db: Db):
    role = membership(db, workspace_id, user.id).role
    return daily_usage(db, workspace_id, user.id, role)


@router.get("/{workspace_id}/members")
def list_members(workspace_id: UUID, user: CurrentUser, db: Db):
    can_manage(db, workspace_id, user.id)
    rows = db.execute(
        select(User.id, User.email, Membership.role).join(Membership, Membership.user_id == User.id)
        .where(Membership.workspace_id == workspace_id).order_by(User.email)
    )
    return [{"id": user_id, "email": email, "role": role} for user_id, email, role in rows]


@router.put("/{workspace_id}/members")
def save_member(workspace_id: UUID, data: MemberInput, user: CurrentUser, db: Db):
    actor = can_manage(db, workspace_id, user.id)
    target = db.scalar(select(User).where(User.email == data.email.casefold(), User.verified_at.is_not(None), ~User.suspended))
    if target is None:
        raise HTTPException(404, "未找到已验证的账号")
    member = db.get(Membership, (workspace_id, target.id))
    if member and member.role == "workspace_owner":
        raise HTTPException(403, "无法修改所有者角色")
    if actor.role == "workspace_admin" and (data.role == "workspace_admin" or (member and member.role == "workspace_admin")):
        raise HTTPException(403, "只有所有者可以管理管理员")
    if member is None:
        member = Membership(workspace_id=workspace_id, user_id=target.id)
        db.add(member)
    member.role = data.role
    db.commit()
    return {"id": target.id, "email": target.email, "role": data.role}


@router.delete("/{workspace_id}/members/{user_id}", status_code=204)
def remove_member(workspace_id: UUID, user_id: UUID, user: CurrentUser, db: Db):
    actor = can_manage(db, workspace_id, user.id)
    member = db.get(Membership, (workspace_id, user_id))
    if member is None:
        return
    if member.role == "workspace_owner" or (member.role == "workspace_admin" and actor.role != "workspace_owner"):
        raise HTTPException(403, "没有移除该成员的权限")
    db.delete(member)
    db.commit()
