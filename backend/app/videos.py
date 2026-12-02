from datetime import datetime, time, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from sqlalchemy import func, select

from .models import AIAccessPolicy, Asset, ImageJob, VideoJob, Workspace, now
from .video_provider import IMAGE_MODEL, MODEL
from .projects import Revision
from .project_store import CREATORS, latest_version, project_access, require_revision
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
    keyframe_asset_id: UUID | None = None
    duration_seconds: Annotated[int, Field(ge=3, le=15)] = 5
    aspect_ratio: Literal["9:16", "16:9", "1:1"] = "9:16"


def today():
    return datetime.combine(now().date(), time.min, tzinfo=timezone.utc)


def video_view(job):
    return {
        "id": job.id, "version": job.version, "shot_id": job.shot_id,
        "status": job.status, "video_url": job.video_url, "asset_id": job.asset_id, "created_at": job.created_at,
        "keyframe_asset_id": job.keyframe_asset_id, "duration_seconds": job.duration_seconds or 5,
        "aspect_ratio": job.aspect_ratio or "9:16",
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
        if ((existing.shot_id, existing.keyframe_asset_id, existing.duration_seconds or 5, existing.aspect_ratio or "9:16")
                != (data.shot_id, data.keyframe_asset_id, data.duration_seconds, data.aspect_ratio)):
            raise HTTPException(409, "请求标识已用于另一镜头")
        return video_view(existing)
    require_revision(project, data.expected_revision)
    version = latest_version(db, project)
    if version is None:
        raise HTTPException(409, "请先确认分镜")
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
    expected_model = IMAGE_MODEL if data.keyframe_asset_id else MODEL
    if data.keyframe_asset_id:
        frame = db.get(Asset, data.keyframe_asset_id)
        if not frame or frame.workspace_id != project.workspace_id or frame.project_id != project.id:
            raise HTTPException(404, "关键帧不存在")
        reviewed = db.scalar(select(ImageJob).where(
            ImageJob.asset_id == frame.id, ImageJob.project_id == project.id,
            ImageJob.shot_id == shot["id"], ImageJob.version == version.number,
            ImageJob.status == "completed", ImageJob.review == "approved",
        ))
        if not reviewed or data.aspect_ratio != "9:16":
            raise HTTPException(409, "请选择当前镜头、当前版本已审核的竖屏关键帧")
    route = next(((model, provider) for model, provider in route_models(db, CAPABILITY)
                  if provider.kind == "fal_video" and model.model_id == expected_model), None)
    if route is None:
        raise HTTPException(503, "请配置适用于当前输入的 fal 视频模型")
    model, provider = route
    text = "\n".join(value for value in (shot.get("video_prompt") or shot["prompt"], shot["role"], shot["shotSize"],
                                           shot["cameraMotion"], shot["lighting"]) if value)
    job = VideoJob(project_id=project.id, workspace_id=project.workspace_id, user_id=user.id,
                   request_key=data.request_key, version=version.number, shot_id=data.shot_id,
                   prompt=text[:2500], provider_id=provider.id, model_id=model.id, model_path=model.model_id,
                   keyframe_asset_id=data.keyframe_asset_id, duration_seconds=data.duration_seconds,
                   aspect_ratio=data.aspect_ratio, status="queued")
    db.add(job)
    db.flush()
    result = video_view(job)
    db.commit()
    return result
