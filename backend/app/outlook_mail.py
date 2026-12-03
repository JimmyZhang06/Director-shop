import base64
import hashlib
import json
import secrets
from urllib.parse import urlencode
from uuid import UUID

import httpx
from cryptography.fernet import InvalidToken
from fastapi import HTTPException
from redis.exceptions import RedisError
from sqlalchemy.dialects.postgresql import insert

from . import config, providers
from .models import OutlookMailSettings
from .security import digest, redis


AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0"
GRAPH = "https://graph.microsoft.com/v1.0"
SCOPE = "offline_access https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read"


class OutlookError(OSError):
    pass


def redirect_uri():
    return config.FRONTEND_ORIGIN.rstrip("/") + "/admin/email"


def pending_key(session_cookie, state):
    return f"director:outlook:{digest(session_cookie)}:{digest(state)}"


def decrypt(value):
    try:
        return providers.cipher().decrypt(value.encode()).decode()
    except (HTTPException, InvalidToken, ValueError) as exc:
        raise OutlookError("无法读取 Outlook 授权，请重新连接邮箱") from exc


def start(session_cookie, client_id, client_secret, sender):
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    pending = providers.encrypt(json.dumps({
        "client_id": str(client_id), "client_secret": client_secret,
        "sender": sender, "verifier": verifier,
    }))
    try:
        redis.set(pending_key(session_cookie, state), pending, ex=600)
    except RedisError as exc:
        raise HTTPException(503, "暂时无法创建 Outlook 授权，请稍后重试") from exc
    params = urlencode({
        "client_id": str(client_id), "response_type": "code", "response_mode": "fragment",
        "redirect_uri": redirect_uri(), "scope": SCOPE, "state": state,
        "code_challenge": challenge, "code_challenge_method": "S256",
        "prompt": "select_account", "login_hint": sender,
    })
    return f"{AUTHORITY}/authorize?{params}"


def tokens(client, client_id, client_secret, **grant):
    try:
        response = client.post(f"{AUTHORITY}/token", data={
            "client_id": str(client_id), "client_secret": client_secret, "scope": SCOPE, **grant,
        })
        data = response.json()
        if not isinstance(data, dict):
            raise OutlookError("微软授权服务返回异常，请稍后重试")
        if data.get("error") == "invalid_client":
            raise OutlookError("微软拒绝了应用凭据，请核对应用 ID 和客户端密钥值")
        if data.get("error") == "invalid_grant":
            raise OutlookError("Outlook 授权已过期或撤销，请重新连接")
        response.raise_for_status()
        if not isinstance(data.get("access_token"), str) or not data["access_token"]:
            raise OutlookError("微软没有返回可用的访问令牌")
        return data
    except (httpx.HTTPError, ValueError) as exc:
        raise OutlookError("暂时无法完成微软授权，请稍后重试") from exc


def connect(db, session_cookie, state, code):
    try:
        encrypted = redis.getdel(pending_key(session_cookie, state))
    except RedisError as exc:
        raise HTTPException(503, "暂时无法读取 Outlook 授权状态") from exc
    if not encrypted:
        raise HTTPException(400, "连接请求已过期或已使用，请重新点击连接")
    pending = json.loads(decrypt(encrypted.decode()))
    with httpx.Client(timeout=10, trust_env=False) as client:
        data = tokens(client, pending["client_id"], pending["client_secret"],
                      grant_type="authorization_code", code=code, redirect_uri=redirect_uri(),
                      code_verifier=pending["verifier"])
        scope_value = data.get("scope")
        scopes = {scope.rsplit("/", 1)[-1].casefold() for scope in scope_value.split()} if isinstance(scope_value, str) else set()
        refresh = data.get("refresh_token")
        if "mail.send" not in scopes or not isinstance(refresh, str) or not refresh:
            raise OutlookError("需要微软发信和持续授权权限，请重新连接")
        try:
            response = client.get(f"{GRAPH}/me", params={"$select": "mail,userPrincipalName"},
                                  headers={"Authorization": f"Bearer {data['access_token']}"})
            response.raise_for_status()
            profile = response.json()
            mailbox = profile.get("mail") or profile.get("userPrincipalName")
        except (httpx.HTTPError, ValueError, AttributeError) as exc:
            raise OutlookError("无法确认已授权的 Outlook 邮箱") from exc
        if not isinstance(mailbox, str) or mailbox.casefold() != pending["sender"].casefold():
            raise OutlookError("已授权的邮箱和填写的发件地址不一致，请重新选择账号")
    values = {
        "client_id": UUID(pending["client_id"]), "sender": mailbox,
        "encrypted_client_secret": providers.encrypt(pending["client_secret"]),
        "encrypted_refresh_token": providers.encrypt(refresh),
    }
    db.execute(insert(OutlookMailSettings).values(id=1, **values)
               .on_conflict_do_update(index_elements=[OutlookMailSettings.id], set_=values))
    return mailbox


def send(connection, message):
    with httpx.Client(timeout=10, trust_env=False) as client:
        data = tokens(client, connection.client_id, decrypt(connection.encrypted_client_secret),
                      grant_type="refresh_token", refresh_token=decrypt(connection.encrypted_refresh_token))
        refresh = data.get("refresh_token")
        if isinstance(refresh, str) and refresh:
            connection.encrypted_refresh_token = providers.encrypt(refresh)
        try:
            response = client.post(f"{GRAPH}/me/sendMail",
                                   headers={"Authorization": f"Bearer {data['access_token']}"},
                                   json={"message": {
                                       "subject": str(message["Subject"]),
                                       "body": {"contentType": "Text", "content": message.get_content()},
                                       "toRecipients": [{"emailAddress": {"address": str(message["To"])}}],
                                   }})
            if response.status_code in (401, 403):
                raise OutlookError("微软拒绝了发信请求，请重新连接 Outlook 并允许发送邮件")
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise OutlookError("Outlook 暂时无法发送邮件，请稍后重试") from exc
