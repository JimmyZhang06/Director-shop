import logging

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from .creation import EXPIRES, finish_generation
from .db import engine
from .models import CreationRecord, now

log = logging.getLogger("uvicorn.error")


def process_next():
    with Session(engine) as db:
        items = db.execute(select(CreationRecord.project_id, CreationRecord.id)
                           .where(CreationRecord.status == "generating", CreationRecord.created_at >= now() - EXPIRES,
                                  CreationRecord.request["defer"].as_boolean().is_(True))
                           .order_by(CreationRecord.created_at, CreationRecord.id).limit(16)).all()
        db.rollback()
        for project_id, record_id in items:
            with engine.connect() as lock:
                key = int.from_bytes(record_id.bytes[:8], "big", signed=True)
                if not lock.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key}):
                    continue
                lock.commit()
                try:
                    finish_generation(db, project_id, record_id)
                except Exception as error:
                    log.warning("creation task failed record_id=%s error=%s", record_id, type(error).__name__)
                    db.rollback()
                    record = db.get(CreationRecord, (project_id, record_id))
                    if record is not None and record.status == "generating":
                        record.status = "failed"
                        db.commit()
                finally:
                    lock.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": key})
                return True
    return False
