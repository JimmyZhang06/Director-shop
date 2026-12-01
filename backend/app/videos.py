from datetime import datetime, time, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from sqlalchemy import func, select

from .models import AIAccessPolicy, VideoJob, Workspace, now
from .projects import CREATORS, Revision, latest_version, project_access, require_revision
from .providers import route_models
from .security import CurrentUser, Db
from .storyboards import ShotId

router = APIRouter(tags=["videos"])
CAPABILITY = "video.generate"


class VideoInput(BaseModel):
    shot_id: ShotId
    request_key: UUID
    expected_revision: Revision
    confirmed: Literal[True]


def today():
    return datetime.combine(now().date(), time.min, tzinfo=timezone.utc)


def video_view(job):
    return {
        "id": job.id, "version": job.version, "shot_id": job.shot_id,
        "status": job.status, "video_url": job.video_url, "created_at": job.created_at,
    }


@router.get("/projects/{project_id}/videos")
def list_videos(project_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id)
    jobs = db.scalars(select(VideoJob).where(VideoJob.project_id == project_id)
                      .order_by(VideoJob.created_at.desc(), VideoJob.id).limit(30))
    return [video_view(job) for job in jobs]


@router.post("/projects/{project_id}/videos", status_code=202)
def queue_video(project_id: UUID, data: VideoInput, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, CREATORS, lock=True)
    existing = db.scalar(select(VideoJob).where(VideoJob.project_id == project.id,
                                                VideoJob.user_id == user.id,
                                                VideoJob.request_key == data.request_key))
    if existing:
        if existing.shot_id != data.shot_id:
            raise HTTPException(409, "请求标识已用于另一镜头")
        return video_view(existing)
    require_revision(project, data.expected_revision)
    version = latest_version(db, project)
    shot = next((item for item in version.shots if item["id"] == data.shot_id), None)
    if shot is None:
        raise HTTPException(422, "已保存分镜中没有该镜头")
    # Serialize reservations across projects in a workspace.
    db.scalar(select(Workspace.id).where(Workspace.id == project.workspace_id).with_for_update())
    policy = db.get(AIAccessPolicy, (CAPABILITY, role))
    if policy is None or policy.daily_limit == 0:
        raise HTTPException(403, "当前角色未开通视频生成")
    used = db.scalar(select(func.count()).select_from(VideoJob).where(
        VideoJob.workspace_id == project.workspace_id, VideoJob.user_id == user.id,
        VideoJob.created_at >= today(),
    ))
    if used >= policy.daily_limit:
        raise HTTPException(429, "已达到今日视频生成额度")
    candidates = route_models(db, CAPABILITY)
    provider = next((provider for _, provider in candidates if provider.kind == "fal_video"), None)
    if provider is None:
        raise HTTPException(503, "请配置可用的 fal 视频模型")
    text = "\n".join(value for value in (shot["prompt"], shot["role"], shot["shotSize"],
                                           shot["cameraMotion"], shot["lighting"]) if value)
    job = VideoJob(project_id=project.id, workspace_id=project.workspace_id, user_id=user.id,
                   request_key=data.request_key, version=version.number, shot_id=data.shot_id,
                   prompt=text[:2500], provider_id=provider.id, status="queued")
    db.add(job)
    db.flush()
    result = video_view(job)
    db.commit()
    return result
