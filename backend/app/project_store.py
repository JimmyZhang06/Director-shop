from fastapi import HTTPException
from sqlalchemy import select

from .models import ConversationTurn, CreationSession, Project, StoryboardVersion, VideoJob
from .workspaces import membership

CREATORS = {"workspace_owner", "workspace_admin", "creator"}
EDITORS = CREATORS | {"editor"}


def project_info(project):
    return {"id": project.id, "workspace_id": project.workspace_id, "title": project.title,
            "preset": project.preset, "revision": project.revision, "updated_at": project.updated_at}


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


def project_progress(db, projects):
    if not projects:
        return {}
    ids = [project.id for project in projects]
    sessions = {item.project_id: item for item in db.scalars(select(CreationSession).where(CreationSession.project_id.in_(ids)))}
    boards = {item.project_id: item for item in db.scalars(select(StoryboardVersion)
              .where(StoryboardVersion.project_id.in_(ids)).distinct(StoryboardVersion.project_id)
              .order_by(StoryboardVersion.project_id, StoryboardVersion.number.desc()))}
    jobs = {}
    for project_id, version, status, shot in db.execute(select(VideoJob.project_id, VideoJob.version, VideoJob.status, VideoJob.shot_id)
                                                        .where(VideoJob.project_id.in_(ids))):
        board = boards.get(project_id)
        if board and version == board.number:
            jobs.setdefault(project_id, []).append((status, shot))
    result = {}
    for project in projects:
        session = sessions.get(project.id)
        board = boards.get(project.id)
        attempts = jobs.get(project.id, [])
        completed = {shot for status, shot in attempts if status == "completed"}
        result[project.id] = {"script_confirmed": bool(session and session.confirmed_script_id),
                              "shots": len(board.shots) if board else 0,
                              "duration": sum(shot["duration"] for shot in board.shots) if board else 0,
                              "production_started": bool(attempts), "completed_shots": len(completed)}
    return result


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
