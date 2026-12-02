import logging
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import image_provider, object_storage
from .assets import STORE_ERRORS, validate_media
from .db import engine
from .models import Asset, ImageJob, Provider, now
from .providers import ProviderError
from .telemetry import record_generation
from .video_provider import VideoRejected

log = logging.getLogger(__name__)


def claim():
    with Session(engine, expire_on_commit=False) as db, db.begin():
        job = db.scalar(select(ImageJob).where(ImageJob.status.in_(("queued", "submitting", "processing")),
                                               ImageJob.next_poll <= now())
                        .order_by(ImageJob.next_poll).limit(1).with_for_update(skip_locked=True))
        if not job:
            return None
        provider = db.get(Provider, job.provider_id)
        if (job.status == "submitting" or job.created_at < now() - timedelta(hours=1)
                or not provider or (job.status == "queued" and not provider.enabled)):
            job.status = "failed"
            record_generation(db, "image.generate", job, "failed")
            return None
        if job.status == "queued":
            job.status = "submitting"
        job.next_poll = now() + timedelta(minutes=3)
        return job, provider, db.get(Asset, job.source_asset_id) if job.source_asset_id else None


def step():
    claimed = claim()
    if not claimed:
        return False
    job, provider, reference = claimed
    status, remote_id, image, mime = "processing", job.remote_id, None, None
    try:
        if job.status == "submitting":
            remote_id = image_provider.submit(provider, job, reference)
        else:
            image = image_provider.poll(provider, remote_id)
            if image:
                mime = validate_media("keyframe", image)
                status = "completed"
    except (VideoRejected, HTTPException):
        status = "failed"
    except ProviderError:
        if job.status == "submitting":
            status = "failed"
        log.warning("Image provider call failed for job %s", job.id)

    with Session(engine) as db, db.begin():
        stored = db.get(ImageJob, job.id, with_for_update=True)
        if stored.status != job.status or stored.next_poll != job.next_poll:
            return True
        if status == "completed":
            key = f"{job.workspace_id}/{job.id}"
            try:
                object_storage.put(key, image, mime)
            except STORE_ERRORS:
                log.warning("Completed image could not be archived job=%s", job.id)
                status = "processing"
            else:
                asset = Asset(id=job.id, workspace_id=job.workspace_id, project_id=job.project_id,
                              kind="keyframe", name=f"{job.shot_id} · 关键帧", storage_key=key,
                              mime_type=mime, file_size=len(image), created_by=job.user_id)
                db.add(asset)
                db.flush()
                stored.asset_id = asset.id
        stored.status, stored.remote_id = status, remote_id
        stored.next_poll = now() + timedelta(seconds=8)
        record_generation(db, "image.generate", stored, status)
    return True
