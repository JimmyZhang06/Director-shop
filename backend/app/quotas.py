from datetime import datetime, time, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from .models import AIAccessPolicy, CapabilityUsage, ChatUsage, VideoJob, now


def today():
    return datetime.combine(now().date(), time.min, tzinfo=timezone.utc)


def count_video_usage(db, workspace_id, user_id, start):
    return db.scalar(select(func.count()).select_from(VideoJob).where(
        VideoJob.workspace_id == workspace_id, VideoJob.user_id == user_id,
        VideoJob.created_at >= start,
    ))


def daily_usage(db, workspace_id, user_id, role):
    start = today()
    day = start.date()
    used = dict(db.execute(select(CapabilityUsage.capability, CapabilityUsage.requests).where(
        CapabilityUsage.workspace_id == workspace_id, CapabilityUsage.user_id == user_id,
        CapabilityUsage.day == day,
    )).all())
    chat = db.get(ChatUsage, (workspace_id, user_id, day))
    used["llm.chat"] = chat.requests if chat else 0
    used["video.generate"] = count_video_usage(db, workspace_id, user_id, start)
    limits = dict(db.execute(select(AIAccessPolicy.capability, AIAccessPolicy.daily_limit)
                             .where(AIAccessPolicy.role == role)).all())
    capabilities = ("llm.chat", "video.generate", "image.generate", "speech.stt", "speech.tts", "vision.analyze")
    return {
        "resets_at": start + timedelta(days=1),
        "items": [{"capability": capability, "used": used.get(capability, 0),
                   "limit": limits.get(capability, 0),
                   "remaining": max(0, limits.get(capability, 0) - used.get(capability, 0))}
                  for capability in capabilities],
    }


def reserve_capability(db, workspace_id, user_id, role, capability):
    policy = db.get(AIAccessPolicy, (capability, role))
    if not policy or not policy.daily_limit:
        raise HTTPException(403, "当前角色未开通该能力")
    table = CapabilityUsage.__table__
    reserved = db.scalar(insert(table).values(workspace_id=workspace_id, user_id=user_id,
                                              day=now().date(), capability=capability, requests=1)
                         .on_conflict_do_update(
                             index_elements=list(table.primary_key.columns),
                             set_={"requests": table.c.requests + 1},
                             where=table.c.requests < policy.daily_limit,
                         ).returning(table.c.requests))
    if reserved is None:
        raise HTTPException(429, "已达到今日能力额度")
