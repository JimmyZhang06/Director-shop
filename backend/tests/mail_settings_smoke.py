"""Run with a migrated, disposable database and Redis. SMTP is simulated."""
import json
import re
import smtplib
from unittest.mock import patch
from uuid import uuid4
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import config, mail, outlook_mail, providers
from app.db import engine
from app.main import app
from app.models import EmailSettings, OutlookMailSettings, User, now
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
    return response.json() if response.content else None


def last_message(connection):
    return connection.send_message.call_args.args[0]


def main():
    admin, address = browser("platform_super_admin")
    reader, _ = browser("platform_operator")
    guest = TestClient(app, base_url=config.FRONTEND_ORIGIN, headers={"Origin": config.FRONTEND_ORIGIN})
    draft = {"host": "smtp.resend.com", "port": 587, "username": "resend", "sender": "director@example.org"}

    with patch.object(config, "SMTP_ALLOWED_HOSTS", "smtp.resend.com"), patch.object(config, "SMTP_HOST", "mail"), \
            patch.object(config, "SMTP_USERNAME", None), patch.object(config, "SMTP_PASSWORD", None), \
            patch.object(config, "SMTP_STARTTLS", False), \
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

    qq_address = "director-fixture@qq.com"
    qq = {"host": "smtp.qq.com", "port": 465, "username": qq_address, "sender": qq_address}
    with (
        patch.object(config, "SMTP_ALLOWED_HOSTS", "smtp.qq.com,smtp.resend.com"),
        patch.object(mail.smtplib, "SMTP_SSL") as tls_transport,
        patch.object(mail.smtplib, "SMTP") as starttls_transport,
    ):
        assert call(admin, "GET", "/admin/email", 200)["ports_by_host"] == {
            "smtp.qq.com": [465], "smtp.resend.com": [587, 2587],
        }
        call(admin, "PUT", "/admin/email", 422, {**draft, "port": 465, "password": SMTP_PASSWORD})
        call(admin, "PUT", "/admin/email", 422, {**qq, "port": 587, "password": SMTP_PASSWORD})
        call(admin, "PUT", "/admin/email", 422, qq)
        saved = call(admin, "PUT", "/admin/email", 200, {**qq, "password": SMTP_PASSWORD})
        assert saved["host"] == qq["host"] and saved["port"] == 465 and not saved["starttls"]
        assert SMTP_PASSWORD not in str(saved)
        assert call(admin, "PUT", "/admin/email", 200, qq) == saved
        assert call(admin, "POST", "/admin/email/test", 200) == {"ok": True}
        connection = tls_transport.return_value.__enter__.return_value
        assert tls_transport.call_args.args == ("smtp.qq.com", 465)
        assert tls_transport.call_args.kwargs["context"].check_hostname
        connection.starttls.assert_not_called()
        starttls_transport.assert_not_called()
        connection.login.assert_called_once_with(qq_address, SMTP_PASSWORD)
        assert last_message(connection)["From"] == qq_address and last_message(connection)["To"] == address

    print("QQ Mail host and port selection, encrypted authorization code and implicit TLS passed.")

    sender = "director-fixture@outlook.com"
    client_id = str(uuid4())
    client_secret = "fixture-outlook-secret"
    code = "fixture-outlook-code"
    posted = []
    grants = []
    real_httpx = httpx.Client

    def microsoft(request):
        if request.url.path.endswith("/token"):
            data = parse_qs(request.content.decode())
            grants.append(data)
            assert data["client_id"] == [client_id] and data["client_secret"] == [client_secret]
            if data["grant_type"] == ["authorization_code"]:
                assert data["code"] == [code] and len(data["code_verifier"][0]) >= 43
                assert data["redirect_uri"] == [config.FRONTEND_ORIGIN + "/admin/email"]
                return httpx.Response(200, json={"access_token": "fixture-profile-token",
                                                  "refresh_token": "fixture-refresh-token",
                                                  "scope": "User.Read Mail.Send"})
            assert data["grant_type"] == ["refresh_token"]
            return httpx.Response(200, json={"access_token": "fixture-send-token",
                                              "refresh_token": "fixture-rotated-token"})
        if request.url.path == "/v1.0/me":
            assert request.headers["authorization"] == "Bearer fixture-profile-token"
            return httpx.Response(200, json={"mail": sender, "userPrincipalName": sender})
        assert request.url.path == "/v1.0/me/sendMail" and request.headers["authorization"] == "Bearer fixture-send-token"
        posted.append(json.loads(request.content)["message"])
        return httpx.Response(202)

    poster = {"client_id": client_id, "client_secret": client_secret, "sender": sender}
    call(reader, "POST", "/admin/email/outlook/start", 403, poster)
    with patch.object(outlook_mail.httpx, "Client",
                      side_effect=lambda **kwargs: real_httpx(transport=httpx.MockTransport(microsoft), **kwargs)):
        started = call(admin, "POST", "/admin/email/outlook/start", 200, poster)
        query = parse_qs(urlsplit(started["authorization_url"]).query)
        assert client_secret not in str(started) and query["response_mode"] == ["fragment"]
        assert query["code_challenge_method"] == ["S256"] and "Mail.Send" in query["scope"][0]
        assert "Mail.Read" not in query["scope"][0]
        payload = {"state": query["state"][0], "code": code}
        other_admin, _ = browser("platform_super_admin")
        call(other_admin, "POST", "/admin/email/outlook/connect", 400, payload)
        assert call(admin, "POST", "/admin/email/outlook/connect", 200, payload) == {"sender": sender}
        call(admin, "POST", "/admin/email/outlook/connect", 400, payload)
        assert call(admin, "GET", "/admin/email", 200)["outlook"]["sender"] == sender
        assert call(admin, "POST", "/admin/email/test", 200) == {"ok": True}
        assert posted[-1]["toRecipients"][0]["emailAddress"]["address"] == address
        call(guest, "POST", "/auth/register", 202,
             {"email": f"{uuid4().hex}@example.org", "password": LOGIN_PASSWORD})
        assert "验证码" in posted[-1]["body"]["content"]
        assert grants[-1]["refresh_token"] == ["fixture-rotated-token"]
        with Session(engine) as db:
            connection = db.get(OutlookMailSettings, 1)
            assert connection.encrypted_client_secret != client_secret
            assert providers.cipher().decrypt(connection.encrypted_refresh_token.encode()) == b"fixture-rotated-token"
        call(admin, "DELETE", "/admin/email/outlook", 204)
        restored = call(admin, "GET", "/admin/email", 200)
        assert restored["outlook"]["sender"] is None and restored["source"] == "admin"

    print("Outlook PKCE, account binding, single-use authorization, token rotation, test email and SMTP fallback passed.")


if __name__ == "__main__":
    main()
