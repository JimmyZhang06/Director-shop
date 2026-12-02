from fastapi import HTTPException
from sqlalchemy.dialects.postgresql import insert

from .models import AIAccessPolicy, CapabilityUsage, now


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
