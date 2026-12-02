"""Run with a migrated, disposable database and Redis. SMTP is simulated."""
import re
import smtplib
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import config, mail, providers
from app.db import engine
from app.main import app
from app.models import EmailSettings, User, now
from app.security import passwords


LOGIN_PASSWORD = "mail-fixture-password"
SMTP_PASSWORD = "fixture-smtp-secret"


def browser(role):
    email = f"{uuid4().hex}@example.org"
    with Session(engine) as db, db.begin():
        db.add(User(email=email, password_hash=passwords.hash(LOGIN_PASSWORD), verified_at=now(), platform_role=role))
    client = TestClient(app, base_url=config.FRONTEND_ORIGIN, headers={"Origin": config.FRONTEND_ORIGIN})
    call(client, "POST", "/auth/login", 200, {"email": email, "password": LOGIN_PASSWORD})
    return client, email


def call(client, method, path, status, payload=None):
    response = client.request(method, "/api/v1" + path, json=payload)
    assert response.status_code == status, (path, response.status_code)
    return response.json()


def last_message(connection):
    return connection.send_message.call_args.args[0]


def main():
    admin, address = browser("platform_super_admin")
    reader, _ = browser("platform_operator")
    guest = TestClient(app, base_url=config.FRONTEND_ORIGIN, headers={"Origin": config.FRONTEND_ORIGIN})
    draft = {"host": "smtp.resend.com", "port": 587, "username": "resend", "sender": "director@example.org"}

    with patch.object(config, "SMTP_ALLOWED_HOSTS", "smtp.resend.com"), patch.object(config, "SMTP_HOST", "mail"), \
            patch.object(config, "SMTP_USERNAME", None), patch.object(config, "SMTP_PASSWORD", None), \
            patch.object(mail.smtplib, "SMTP") as transport:
        connection = transport.return_value.__enter__.return_value
        assert call(admin, "GET", "/admin/email", 200)["source"] == "environment"
        assert call(admin, "POST", "/admin/email/test", 200) == {"ok": True}
        connection.login.assert_not_called()
        assert last_message(connection)["To"] == address
        call(guest, "GET", "/admin/email", 401)
        call(reader, "PUT", "/admin/email", 403, {**draft, "password": SMTP_PASSWORD})
        call(admin, "PUT", "/admin/email", 422, {**draft, "port": 25, "password": SMTP_PASSWORD})
        call(admin, "PUT", "/admin/email", 422, {**draft, "host": "smtp.example.org", "password": SMTP_PASSWORD})
        call(admin, "PUT", "/admin/email", 422, draft)

        saved = call(admin, "PUT", "/admin/email", 200, {**draft, "password": SMTP_PASSWORD})
        assert saved["source"] == "admin" and saved["password_set"] and saved["starttls"]
        assert SMTP_PASSWORD not in str(saved) and "password" not in saved
        with Session(engine) as db:
            encrypted = db.get(EmailSettings, 1).encrypted_password
        assert encrypted != SMTP_PASSWORD
        assert providers.cipher().decrypt(encrypted.encode()).decode() == SMTP_PASSWORD
        assert call(admin, "GET", "/admin/email", 200) == saved

        changed_sender = {**draft, "sender": "new-sender@example.org"}
        call(admin, "PUT", "/admin/email", 200, changed_sender)
        call(admin, "PUT", "/admin/email", 422, {**changed_sender, "port": 2587})
        with Session(engine) as db:
            assert db.get(EmailSettings, 1).encrypted_password == encrypted

        assert call(admin, "POST", "/admin/email/test", 200) == {"ok": True}
        transport.assert_called_with("smtp.resend.com", 587, timeout=5)
        connection.starttls.assert_called_once()
        connection.login.assert_called_with("resend", SMTP_PASSWORD)
        assert last_message(connection)["From"] == changed_sender["sender"]
        assert last_message(connection)["To"] == address

        member = {"email": f"{uuid4().hex}@example.org", "password": LOGIN_PASSWORD}
        call(guest, "POST", "/auth/register", 202, member)
        message = last_message(connection)
        assert message["From"] == changed_sender["sender"] and message["To"] == member["email"]
        code = re.search(r"\b\d{6}\b", message.get_content()).group()
        call(guest, "POST", "/auth/verify", 200, {**member, "code": code})
        call(guest, "POST", "/auth/forgot-password", 202, {"email": member["email"]})
        code = re.search(r"\b\d{6}\b", last_message(connection).get_content()).group()
        call(guest, "POST", "/auth/reset-password", 200, {**member, "password": "reset-fixture-password", "code": code})

        connection.login.side_effect = smtplib.SMTPAuthenticationError(535, b"raw-service-detail")
        failure = call(admin, "POST", "/admin/email/test", 200)
        assert failure["ok"] is False and "SMTP" in failure["reason"]
        audit = call(admin, "GET", "/admin/audit", 200)
        assert {"email.update", "email.test.ok", "email.test.failed"} <= {row["action"] for row in audit}
        assert all(value not in repr(audit) + repr(failure) for value in (SMTP_PASSWORD, encrypted, "raw-service-detail"))

    print("Persisted encrypted SMTP, legacy SMTP, permissions, tests, verification, reset and safe diagnostics passed.")


if __name__ == "__main__":
    main()
