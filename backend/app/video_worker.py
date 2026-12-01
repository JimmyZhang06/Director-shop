"""Submit each billable task at most once and reconcile fal queue status."""

import logging
import time
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import video_provider
from .db import engine
from .models import Provider, VideoJob, now
from .providers import ProviderError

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
            return None
        provider = db.get(Provider, job.provider_id)
        if provider is None or (job.status == "queued" and not provider.enabled):
            job.status = "failed"
            return None
        if job.status == "queued":
            job.status = "submitting"
        job.next_poll = now() + timedelta(minutes=3)
        return job, provider


def step():
    claimed = claim()
    if not claimed:
        return False
    job, provider = claimed
    status, remote_id, url = "processing", job.remote_id, None
    try:
        if job.status == "submitting":
            remote_id = video_provider.submit(provider, job.prompt)
        else:
            url = video_provider.poll(provider, job.remote_id)
            if url:
                status = "completed"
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
            stored.status, stored.remote_id, stored.video_url = status, remote_id, url
            stored.next_poll = now() + timedelta(seconds=8)
    return True


def main():
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            if step():
                continue
        except Exception:
            log.error("Video worker step failed")
        time.sleep(2)


if __name__ == "__main__":
    main()
