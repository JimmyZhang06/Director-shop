import logging
from decimal import Decimal
from time import monotonic

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .db import engine
from .models import AIInvocation, AIModel, now

log = logging.getLogger("uvicorn.error")


def observe(capability, model_id, started, *, succeeded, result=None):
    try:
        with Session(engine) as db, db.begin():
            db.add(AIInvocation(
                model_id=model_id, capability=capability, succeeded=succeeded,
                elapsed_ms=round((monotonic() - started) * 1000), tokens=getattr(result, "_provider_tokens", None),
            ))
    except SQLAlchemyError:
        log.warning("failed to record AI invocation capability=%s model_id=%s", capability, model_id)


def record_generation(db, capability, job, status):
    if status not in {"completed", "failed"}:
        return
    model = db.get(AIModel, job.model_id) if job.model_id else None
    parameters = model.parameters if model else {}
    unit = "estimated_usd_per_second" if capability == "video.generate" else "estimated_usd_per_image"
    price = parameters.get(unit)
    multiplier = (job.duration_seconds or 5) if capability == "video.generate" else 1
    estimate = Decimal(str(price)) * multiplier if status == "completed" and price is not None else None
    db.add(AIInvocation(model_id=job.model_id, capability=capability, succeeded=status == "completed",
                        elapsed_ms=max(0, round((now() - job.created_at).total_seconds() * 1000)),
                        estimated_usd=estimate))
