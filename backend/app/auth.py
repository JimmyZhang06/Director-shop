import hmac
import secrets
from datetime import timedelta
from typing import Annotated, Literal

from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from . import config, mail
from .models import Challenge, LoginSession, Membership, User, Workspace, now
from .security import COOKIE, CurrentUser, Db, digest, dummy_hash, limit, passwords

router = APIRouter(prefix="/auth", tags=["auth"])
Password = Annotated[str, Field(min_length=12, max_length=128)]
SESSION_TTL = timedelta(days=7)
Purpose = Literal["verify", "reset"]


class EmailInput(BaseModel):
    email: EmailStr


class Credentials(EmailInput):
    password: Password


class CodeInput(EmailInput):
    code: str = Field(pattern=r"^[0-9]{6}$")


class CodeWithPassword(CodeInput):
    password: Password


class ProfileInput(BaseModel):
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


def account(db, email, lock=False):
    query = select(User).where(User.email == email)
    return db.scalar(query.with_for_update() if lock else query)


def throttle(request, action, email, max_email, max_ip):
    limit(f"{action}:ip", request.client.host if request.client else "unknown", max_ip, 3600)
    limit(f"{action}:email", email, max_email, 3600)


def issue_code(db, user, purpose: Purpose, pending_password_hash=None):
    challenge = db.get(Challenge, (user.id, purpose))
    if challenge and challenge.expires_at > now() + timedelta(minutes=4):
        return
    code = f"{secrets.randbelow(1_000_000):06d}"
    if challenge is None:
        challenge = Challenge(user_id=user.id, purpose=purpose)
        db.add(challenge)
    challenge.digest = digest(f"{user.id}:{purpose}:{code}")
    challenge.expires_at = now() + timedelta(minutes=5)
    challenge.attempts = 0
    challenge.pending_password_hash = pending_password_hash
    try:
        mail.send_code(db, user.email, purpose, code)
    except (OSError, TimeoutError) as exc:
        raise HTTPException(503, "邮件服务暂不可用") from exc
    db.commit()


def consume_code(db, email, purpose: Purpose, code):
    user = account(db, email, lock=True)
    challenge = db.get(Challenge, (user.id, purpose)) if user and not user.suspended else None
    if challenge and challenge.expires_at > now() and challenge.attempts < 5:
        if hmac.compare_digest(challenge.digest, digest(f"{user.id}:{purpose}:{code}")):
            db.delete(challenge)
            return user, challenge
        challenge.attempts += 1
        db.commit()
    raise HTTPException(400, "验证码无效或已过期")


@router.post("/register", status_code=202)
def register(data: Credentials, request: Request, db: Db):
    email = data.email.casefold()
    throttle(request, "register", email, 5, 20)
    password_hash = passwords.hash(data.password)
    db.execute(insert(User).values(email=email, password_hash=password_hash).on_conflict_do_nothing(index_elements=["email"]))
    user = account(db, email, lock=True)
    if not user.verified_at and not user.suspended:
        issue_code(db, user, "verify", password_hash)
    return {"accepted": True}


@router.post("/verify")
def verify(data: CodeWithPassword, request: Request, db: Db):
    email = data.email.casefold()
    throttle(request, "verify", email, 15, 60)
    user, challenge = consume_code(db, email, "verify", data.code)
    try:
        passwords.verify(challenge.pending_password_hash, data.password)
    except VerifyMismatchError:
        raise HTTPException(400, "注册密码不匹配，请使用发送此验证码时设置的密码") from None
    user.password_hash = challenge.pending_password_hash
    user.verified_at = now()
    workspace = Workspace(name="我的工作空间")
    db.add(workspace)
    db.flush()
    db.add(Membership(workspace_id=workspace.id, user_id=user.id, role="workspace_owner"))
    db.commit()
    return {"verified": True}


@router.post("/login")
def login(data: Credentials, request: Request, response: Response, db: Db):
    email = data.email.casefold()
    throttle(request, "login", email, 15, 90)
    user = account(db, email, lock=True)
    try:
        passwords.verify(user.password_hash if user else dummy_hash, data.password)
    except VerifyMismatchError:
        raise HTTPException(401, "邮箱或密码无效，或账号尚未验证") from None
    if not user or not user.verified_at or user.suspended:
        raise HTTPException(401, "邮箱或密码无效，或账号尚未验证")
    old_token = request.cookies.get(COOKIE)
    if old_token:
        db.execute(delete(LoginSession).where(LoginSession.digest == digest(old_token)))
    token = secrets.token_urlsafe(32)
    db.add(LoginSession(digest=digest(token), user_id=user.id, expires_at=now() + SESSION_TTL))
    db.commit()
    response.set_cookie(COOKIE, token, max_age=int(SESSION_TTL.total_seconds()),
                        secure=not config.DEVELOPMENT, httponly=True, samesite="lax")
    return {"email": user.email}


@router.post("/forgot-password", status_code=202)
def forgot(data: EmailInput, request: Request, db: Db):
    email = data.email.casefold()
    throttle(request, "forgot", email, 5, 20)
    user = account(db, email, lock=True)
    if user and user.verified_at and not user.suspended:
        issue_code(db, user, "reset")
    return {"accepted": True}


@router.post("/reset-password")
def reset(data: CodeWithPassword, request: Request, db: Db):
    email = data.email.casefold()
    throttle(request, "reset", email, 15, 60)
    user, _ = consume_code(db, email, "reset", data.code)
    user.password_hash = passwords.hash(data.password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    db.commit()
    return {"reset": True}


@router.get("/me")
def me(user: CurrentUser):
    return {"id": user.id, "email": user.email, "display_name": user.display_name, "platform_role": user.platform_role}


@router.put("/me")
def update_profile(data: ProfileInput, user: CurrentUser, db: Db):
    user.display_name = data.display_name
    db.commit()
    return me(user)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Db):
    token = request.cookies.get(COOKIE)
    if token:
        db.execute(delete(LoginSession).where(LoginSession.digest == digest(token)))
        db.commit()
    response.delete_cookie(COOKIE, secure=not config.DEVELOPMENT, httponly=True, samesite="lax")


@router.post("/logout-all", status_code=204)
def logout_all(user: CurrentUser, response: Response, db: Db):
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    db.commit()
    response.delete_cookie(COOKIE, secure=not config.DEVELOPMENT, httponly=True, samesite="lax")
