import logging
from time import monotonic
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from sqlalchemy import text

from . import admin, assets, auth, catalog, config, creation, images, projects, references, speech, videos, workspaces
from .agent import runs
from .security import Db, redis

app = FastAPI(title="DIRECTOR API", version="1.0.0")
log = logging.getLogger("uvicorn.error")


def error(request, status, code, message, headers=None):
    return JSONResponse(
        {"error": {"code": code, "message": message}, "request_id": request.state.request_id},
        status_code=status, headers=headers,
    )


@app.middleware("http")
async def request_context(request: Request, call_next):
    request.state.request_id = uuid4().hex
    started = monotonic()
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.get("origin") != config.FRONTEND_ORIGIN:
        response = error(request, 403, "ORIGIN_DENIED", "请求来源未获授权")
    else:
        try:
            response = await call_next(request)
        except Exception:
            log.error("Unhandled request error request_id=%s", request.state.request_id)
            response = error(request, 500, "INTERNAL_ERROR", "服务暂不可用")
    response.headers["X-Request-ID"] = request.state.request_id
    response.headers["Cache-Control"] = "no-store"
    log.info("request_id=%s method=%s status=%s duration_ms=%.0f", request.state.request_id,
             request.method, response.status_code, (monotonic() - started) * 1000)
    return response


@app.exception_handler(HTTPException)
async def http_error(request, exc):
    return error(request, exc.status_code, f"HTTP_{exc.status_code}", exc.detail, exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_error(request, _):
    return error(request, 422, "INVALID_INPUT", "请检查输入格式和长度")


@app.get("/api/v1/health")
def health(db: Db):
    db.execute(text("SELECT 1"))
    redis.ping()
    return {"status": "ok"}


app.include_router(auth.router, prefix="/api/v1")
app.include_router(workspaces.router, prefix="/api/v1")
app.include_router(admin.router, prefix="/api/v1")
app.include_router(projects.router, prefix="/api/v1")
app.include_router(creation.router, prefix="/api/v1")
app.include_router(videos.router, prefix="/api/v1")
app.include_router(catalog.router, prefix="/api/v1")
app.include_router(assets.router, prefix="/api/v1")
app.include_router(runs.router, prefix="/api/v1")
app.include_router(references.router, prefix="/api/v1")
app.include_router(images.router, prefix="/api/v1")
app.include_router(speech.router, prefix="/api/v1")
