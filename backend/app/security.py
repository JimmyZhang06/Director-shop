import hashlib
import hmac
from typing import Annotated

from argon2 import PasswordHasher
from fastapi import Depends, HTTPException, Request
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy.orm import Session

from .config import REDIS_URL, SECRET
from .db import database
from .models import LoginSession, User, now

COOKIE = "director_session"
passwords = PasswordHasher()
dummy_hash = passwords.hash("dummy password for missing account")
redis = Redis.from_url(REDIS_URL, socket_connect_timeout=2, socket_timeout=2)
Db = Annotated[Session, Depends(database)]


def digest(value: str) -> str:
    return hmac.new(SECRET, value.encode(), hashlib.sha256).hexdigest()


def limit(bucket: str, subject: str, maximum: int, seconds: int):
    key = f"director:limit:{bucket}:{digest(subject)}"
    try:
        count = redis.eval(
            "local n=redis.call('INCR',KEYS[1]); "
            "if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
            1, key, seconds,
        )
    except RedisError as exc:
        raise HTTPException(503, "限流服务暂不可用") from exc
    if count > maximum:
        raise HTTPException(429, "请求过于频繁，请稍后重试")


def current_user(request: Request, db: Db) -> User:
    token = request.cookies.get(COOKIE)
    session = db.get(LoginSession, digest(token)) if token else None
    if session and session.expires_at > now():
        user = db.get(User, session.user_id)
        if user and user.verified_at and not user.suspended:
            return user
    raise HTTPException(401, "请登录")


CurrentUser = Annotated[User, Depends(current_user)]
