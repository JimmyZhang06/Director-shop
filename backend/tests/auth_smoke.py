"""Run against the local Vite, API and Mailpit stack."""
import json
import os
import re
import time
import unittest
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen
from uuid import uuid4

ORIGIN = os.environ.get("DIRECTOR_TEST_ORIGIN", "http://localhost:5173")
MAIL = "http://localhost:8025/api/v1"
PASSWORD = "Development-password-123!"
NEW_PASSWORD = "Development-password-456!"


def client():
    return build_opener(HTTPCookieProcessor(CookieJar()))


class AuthSmoke(unittest.TestCase):
    def call(self, browser, method, path, expected, body=None, origin=ORIGIN):
        request = Request(
            ORIGIN + "/api/v1" + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Origin": origin, "Content-Type": "application/json"},
            method=method,
        )
        try:
            response = browser.open(request, timeout=10)
        except HTTPError as exc:
            response = exc
        with response:
            raw = response.read()
            self.assertEqual(response.status, expected, raw)
            self.assertTrue(response.headers.get("X-Request-ID"))
        return json.loads(raw) if raw else None

    def code(self, email, subject):
        for _ in range(30):
            with urlopen(MAIL + f"/search?query=to:{email}", timeout=5) as response:
                for msg in json.load(response).get("messages", []):
                    if subject in msg["Subject"]:
                        with urlopen(MAIL + "/message/" + msg["ID"], timeout=5) as detail:
                            return re.search(r"\b\d{6}\b", json.load(detail)["Text"]).group()
            time.sleep(0.2)
        self.fail("Mailpit did not receive the verification email")

    def signup(self, browser):
        email = f"{uuid4().hex}@example.com"
        credentials = {"email": email, "password": PASSWORD}
        self.call(browser, "POST", "/auth/register", 202, credentials)
        self.call(browser, "POST", "/auth/login", 401, credentials)
        code = self.code(email, "验证邮箱")
        verify = {**credentials, "code": code}
        self.call(browser, "POST", "/auth/verify", 400, {**verify, "password": NEW_PASSWORD})
        self.call(browser, "POST", "/auth/verify", 200, verify)
        self.call(browser, "POST", "/auth/verify", 400, verify)
        self.call(browser, "POST", "/auth/login", 200, credentials)
        return email

    def test_auth_workspace_and_revocation(self):
        owner, viewer, extra_session = client(), client(), client()
        self.call(owner, "GET", "/health", 200)
        self.call(owner, "GET", "/auth/me", 401)
        self.call(owner, "POST", "/auth/logout", 403, origin="https://untrusted.example")
        owner_email = self.signup(owner)
        viewer_email = self.signup(viewer)
        self.assertEqual(self.call(owner, "GET", "/auth/me", 200)["email"], owner_email)
        workspace = self.call(owner, "POST", "/workspaces", 201, {"name": "验收空间"})
        path = "/workspaces/" + workspace["id"]
        self.call(viewer, "GET", path, 404)
        self.call(owner, "PUT", path + "/members", 200, {"email": viewer_email, "role": "viewer"})
        self.assertEqual(self.call(viewer, "GET", path, 200)["role"], "viewer")
        self.call(viewer, "GET", path + "/members", 403)
        viewer_id = self.call(viewer, "GET", "/auth/me", 200)["id"]
        self.call(owner, "DELETE", path + "/members/" + viewer_id, 204)
        self.call(viewer, "GET", path, 404)
        self.call(extra_session, "POST", "/auth/login", 200, {"email": owner_email, "password": PASSWORD})
        self.call(owner, "POST", "/auth/forgot-password", 202, {"email": owner_email})
        code = self.code(owner_email, "重置密码")
        self.call(owner, "POST", "/auth/reset-password", 200,
                  {"email": owner_email, "code": code, "password": NEW_PASSWORD})
        self.call(extra_session, "GET", "/auth/me", 401)
        self.call(owner, "GET", "/auth/me", 401)
        self.call(owner, "POST", "/auth/login", 401, {"email": owner_email, "password": PASSWORD})
        self.call(owner, "POST", "/auth/login", 200, {"email": owner_email, "password": NEW_PASSWORD})
        self.call(owner, "POST", "/auth/logout", 204)
        self.call(owner, "GET", "/auth/me", 401)


if __name__ == "__main__":
    unittest.main()
