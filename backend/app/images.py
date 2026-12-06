from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select

from .media_models import matches
from .models import Asset, ImageJob
from .project_store import CREATORS, EDITORS, latest_version, project_access, require_revision, storyboard_needs_confirmation
from .projects import Revision
from .providers import route_models
from .quotas import reserve_capability
from .security import CurrentUser, Db
from .storyboards import ShotId

router = APIRouter(prefix="/projects/{project_id}/images", tags=["images"])
CAPABILITY = "image.generate"


class ImageInput(BaseModel):
    shot_id: ShotId
    request_key: UUID
    expected_revision: Revision
    source_asset_id: UUID | None = None
    confirmed: Literal[True]


class ReviewInput(BaseModel):
    review: Literal["approved", "rejected"]


def image_view(job):
    return {"id": job.id, "shot_id": job.shot_id, "version": job.version,
            "status": job.status, "review": job.review, "asset_id": job.asset_id,
            "source_asset_id": job.source_asset_id, "created_at": job.created_at}


@router.get("")
def list_images(project_id: UUID, user: CurrentUser, db: Db):
    project_access(db, project_id, user.id)
    return [image_view(job) for job in db.scalars(select(ImageJob).where(ImageJob.project_id == project_id)
                                                 .order_by(ImageJob.created_at.desc(), ImageJob.id).limit(30))]


@router.post("", status_code=202)
def queue_image(project_id: UUID, data: ImageInput, user: CurrentUser, db: Db):
    project, role = project_access(db, project_id, user.id, CREATORS, lock=True)
    existing = db.scalar(select(ImageJob).where(ImageJob.project_id == project_id,
                                               ImageJob.user_id == user.id, ImageJob.request_key == data.request_key))
    if existing:
        if (existing.shot_id, existing.source_asset_id) != (data.shot_id, data.source_asset_id):
            raise HTTPException(409, "请求标识已用于另一张关键帧")
        return image_view(existing)
    require_revision(project, data.expected_revision)
    version = latest_version(db, project)
    if version is None or storyboard_needs_confirmation(db, project.id):
        raise HTTPException(409, "请先确认当前剧本的分镜")
    shot = next((item for item in version.shots if item["id"] == data.shot_id), None)
    if not shot:
        raise HTTPException(422, "已保存分镜中没有该镜头")
    asset = db.get(Asset, data.source_asset_id) if data.source_asset_id else None
    if data.source_asset_id and (not asset or asset.workspace_id != project.workspace_id or asset.kind != "product_image"):
        raise HTTPException(404, "商品参考图不存在")
    mode = "reference_image" if asset else "image"
    candidate = next(((model, provider) for model, provider in route_models(db, CAPABILITY)
                      if matches(mode, model, provider)), None)
    if not candidate:
        raise HTTPException(503, "没有适用于当前输入的图片模型")
    model, provider = candidate
    reserve_capability(db, project.workspace_id, user.id, role, CAPABILITY)
    prompt = shot.get("image_prompt") or shot["prompt"] or " ".join((shot["role"], shot["shotSize"], shot["lighting"]))
    job = ImageJob(project_id=project_id, workspace_id=project.workspace_id, user_id=user.id,
                   request_key=data.request_key, version=version.number, shot_id=shot["id"], model_id=model.id,
                   model_path=model.model_id, provider_id=provider.id,
                   source_asset_id=data.source_asset_id, prompt=prompt, status="queued")
    db.add(job)
    db.flush()
    result = image_view(job)
    db.commit()
    return result


@router.put("/{job_id}/review")
def review_image(project_id: UUID, job_id: UUID, data: ReviewInput, user: CurrentUser, db: Db):
    project, _ = project_access(db, project_id, user.id, EDITORS, lock=True)
    job = db.get(ImageJob, job_id, with_for_update=True)
    if not job or job.project_id != project.id:
        raise HTTPException(404, "关键帧任务不存在")
    version = latest_version(db, project)
    if (version is None or storyboard_needs_confirmation(db, project.id) or job.status != "completed"
            or not job.asset_id or job.version != version.number):
        raise HTTPException(409, "仅可审核当前分镜版本中已生成的关键帧")
    job.review = data.review
    result = image_view(job)
    db.commit()
    return result
