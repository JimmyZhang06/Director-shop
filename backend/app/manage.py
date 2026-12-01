"""Explicit administrative operations for a trusted deployment operator."""

import argparse

from pydantic import EmailStr, TypeAdapter
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import engine
from .models import AuditLog, User


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("email")
    parser.add_argument("role", choices=["platform_super_admin", "platform_operator", "none"])
    options = parser.parse_args()
    email = TypeAdapter(EmailStr).validate_python(options.email).casefold()
    with Session(engine) as db, db.begin():
        account = db.scalar(select(User).where(User.email == email).with_for_update())
        if account is None or account.verified_at is None or account.suspended:
            parser.error("account must be verified and active")
        account.platform_role = None if options.role == "none" else options.role
        db.add(AuditLog(actor_id=account.id, action=f"cli.platform_role.{options.role}",
                        target=str(account.id), request_id="deployment-cli"))
    print("Platform role updated.")


if __name__ == "__main__":
    main()
