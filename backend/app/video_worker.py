"""Submit each billable task at most once and reconcile fal queue status."""

import logging
import time
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import image_provider, image_worker, object_storage, video_provider
from .assets import STORE_ERRORS
from .db import engine
from .media_models import DASHSCOPE_KIND
from .models import Asset, Provider, VideoJob, now
from .providers import ProviderError
from .telemetry import record_generation

log = logging.getLogger(__name__)


def claim():
    with Session(engine, expire_on_commit=False) as db, db.begin():
        job = db.scalar(select(VideoJob).where(
            VideoJob.status.in_(("queued", "submitting", "processing")),
            VideoJob.next_poll <= now(),
        ).order_by(VideoJob.next_poll).limit(1).with_for_update(skip_locked=True))
        if not job:
            return None
        if job.status == "submitting" or job.created_at < now() - timedelta(hours=2):
            job.status = "failed"
            record_generation(db, "video.generate", job, "failed")
            return None
        provider = db.get(Provider, job.provider_id)
        if provider is None or (job.status == "queued" and not provider.enabled):
            job.status = "failed"
            record_generation(db, "video.generate", job, "failed")
            return None
        if job.status == "queued":
            job.status = "submitting"
        job.next_poll = now() + timedelta(minutes=3)
        frame = db.get(Asset, job.keyframe_asset_id) if job.keyframe_asset_id else None
        return job, provider, frame


def step():
    claimed = claim()
    if not claimed:
        return False
    job, provider, frame = claimed
    archive_required = provider.kind == DASHSCOPE_KIND
    video = None
    status, remote_id, url = "processing", job.remote_id, None
    try:
        if job.status == "submitting":
            remote_id = video_provider.submit(provider, job.prompt, model=job.model_path or video_provider.MODEL,
                                              duration=job.duration_seconds or 5, aspect_ratio=job.aspect_ratio or "9:16",
                                              image=image_provider.image_data(frame, provider_kind=provider.kind, portrait=archive_required) if frame else None)
        else:
            url = video_provider.poll(provider, job.remote_id)
            if url:
                status = "completed"
                if job.model_id or archive_required:
                    try:
                        candidate = image_provider.download_media(url, 40 * 1024**2, provider_kind=provider.kind)
                        if candidate[4:8] == b"ftyp":
                            video = candidate
                        elif archive_required:
                            raise video_provider.VideoRejected("DashScope did not return an MP4")
                    except video_provider.VideoRejected:
                        if archive_required:
                            raise
                        log.warning("Generated video could not be archived job=%s", job.id)
                    except ProviderError:
                        log.warning("Generated video could not be downloaded for archive job=%s", job.id)
                if archive_required and video is None:
                    status = "processing"
    except video_provider.VideoRejected:
        status = "failed"
    except ProviderError:
        # A failed submission can be ambiguous: never submit it again automatically.
        if job.status == "submitting":
            status = "failed"
        log.warning("Video provider call failed for job %s", job.id)
    with Session(engine) as db, db.begin():
        stored = db.get(VideoJob, job.id, with_for_update=True)
        if stored.status == job.status and stored.next_poll == job.next_poll:
            if video is not None:
                key = f"{job.workspace_id}/{job.id}"
                try:
                    object_storage.put(key, video, "video/mp4")
                except STORE_ERRORS:
                    log.warning("Generated video could not be archived job=%s", job.id)
                    if archive_required:
                        status = "processing"
                else:
                    asset = Asset(id=job.id, workspace_id=job.workspace_id, project_id=job.project_id,
                                  name=f"{job.shot_id} · 视频", kind="generated_video", storage_key=key,
                                  mime_type="video/mp4", file_size=len(video), created_by=job.user_id)
                    db.add(asset)
                    db.flush()
                    stored.asset_id = asset.id
            stored.status, stored.remote_id, stored.video_url = status, remote_id, None if archive_required else url
            stored.next_poll = now() + timedelta(seconds=8)
            record_generation(db, "video.generate", stored, status)
    return True


def main():
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            worked = step()
            if image_worker.step() or worked:
                continue
        except Exception:
            log.error("Video worker step failed")
        time.sleep(2)


if __name__ == "__main__":
    main()
