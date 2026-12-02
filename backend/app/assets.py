import logging
import re
from io import BytesIO
from typing import Annotated, Literal
from uuid import UUID, uuid4

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from PIL import Image, UnidentifiedImageError
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from . import object_storage
from .catalog import require_catalog_write
from .models import Asset
from .project_store import project_access
from .security import CurrentUser, Db, limit
from .workspaces import membership

router = APIRouter(prefix="/workspaces/{workspace_id}/assets", tags=["assets"])
log = logging.getLogger("uvicorn.error")
Kind = Literal["product_image", "shop_image", "logo", "reference_video"]
IMAGE_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
STORE_ERRORS = (BotoCoreError, ClientError, ValueError)


def asset_view(asset):
    return {"id": asset.id, "project_id": asset.project_id, "name": asset.name, "kind": asset.kind,
            "mime_type": asset.mime_type, "file_size": asset.file_size, "created_at": asset.created_at}


def validate_media(kind, data):
    if kind == "reference_video":
        if len(data) >= 16 and data[4:8] == b"ftyp" and data[8:12] != b"qt  ":
            return "video/mp4"
        raise HTTPException(422, "参考视频需要 MP4 文件")
    try:
        with Image.open(BytesIO(data), formats=list(IMAGE_FORMATS)) as image:
            if image.width * image.height > 32_000_000:
                raise ValueError("image dimensions too large")
            image.load()
            return IMAGE_FORMATS[image.format]
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError):
        raise HTTPException(422, "图片必须是有效的 JPEG、PNG 或 WebP，且不超过 3200 万像素") from None


def store_asset(db, workspace_id, user_id, project_id, kind, name, data):
    mime = validate_media(kind, data)
    asset_id = uuid4()
    asset = Asset(id=asset_id, workspace_id=workspace_id, project_id=project_id,
                  kind=kind, name=name, storage_key=f"{workspace_id}/{asset_id}",
                  mime_type=mime, file_size=len(data), created_by=user_id)
    try:
        object_storage.put(asset.storage_key, data, mime)
    except STORE_ERRORS:
        raise HTTPException(503, "素材存储暂不可用") from None
    try:
        db.add(asset)
        db.flush()
        result = asset_view(asset)
        db.commit()
    except Exception:
        db.rollback()
        try:
            object_storage.remove(asset.storage_key)
        except STORE_ERRORS:
            log.warning("asset cleanup failed asset_id=%s", asset_id)
        raise
    return result


@router.get("")
def list_assets(workspace_id: UUID, user: CurrentUser, db: Db, kind: Kind | None = None,
                offset: Annotated[int, Query(ge=0)] = 0):
    membership(db, workspace_id, user.id)
    query = select(Asset).where(Asset.workspace_id == workspace_id)
    if kind:
        query = query.where(Asset.kind == kind)
    return [asset_view(asset) for asset in db.scalars(
        query.order_by(Asset.created_at.desc(), Asset.id).offset(offset).limit(50))]


@router.post("", status_code=201)
async def upload_asset(workspace_id: UUID, user: CurrentUser, db: Db, request: Request, kind: Kind,
                       name: Annotated[str, Query(min_length=1, max_length=120)], project_id: UUID | None = None):
    def authorize():
        require_catalog_write(db, workspace_id, user.id)
        if project_id:
            project, _ = project_access(db, project_id, user.id)
            if project.workspace_id != workspace_id or kind == "product_image":
                raise HTTPException(422, "素材关联的项目不适用于当前工作空间或类型")
        limit("asset-upload", str(user.id), 30, 3600)
        return user.id

    user_id = await run_in_threadpool(authorize)
    await run_in_threadpool(db.rollback)
    maximum = 40 * 1024**2 if kind == "reference_video" else 8 * 1024**2
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > maximum:
            raise HTTPException(413, "素材超过上传大小限制")
        data.extend(chunk)
    return await run_in_threadpool(store_asset, db, workspace_id, user_id, project_id, kind, name.strip(), bytes(data))


@router.get("/{asset_id}/content")
def asset_content(workspace_id: UUID, asset_id: UUID, user: CurrentUser, db: Db, request: Request):
    membership(db, workspace_id, user.id)
    asset = db.get(Asset, asset_id)
    if asset is None or asset.workspace_id != workspace_id:
        raise HTTPException(404, "素材不存在")
    byte_range = request.headers.get("range") if asset.mime_type == "video/mp4" else None
    if byte_range and not re.fullmatch(r"bytes=(?:[0-9]{1,12}-[0-9]{0,12}|-[0-9]{1,12})", byte_range):
        raise HTTPException(416, "无效的媒体读取范围", headers={"Content-Range": f"bytes */{asset.file_size}"})
    try:
        download = object_storage.download(asset.storage_key, byte_range)
    except ClientError as exc:
        if exc.response["ResponseMetadata"]["HTTPStatusCode"] == 416:
            raise HTTPException(416, "素材范围超出文件大小",
                                headers={"Content-Range": f"bytes */{asset.file_size}"}) from None
        raise HTTPException(503, "素材暂不可用") from None
    except STORE_ERRORS:
        raise HTTPException(503, "素材暂不可用") from None

    def chunks():
        body = download["Body"]
        with body:
            yield from body.iter_chunks()

    headers = {"Content-Length": str(download["ContentLength"]), "X-Content-Type-Options": "nosniff"}
    if asset.mime_type == "video/mp4":
        headers["Accept-Ranges"] = "bytes"
    if "ContentRange" in download:
        headers["Content-Range"] = download["ContentRange"]
    return StreamingResponse(chunks(), media_type=asset.mime_type, headers=headers,
                             status_code=206 if "Content-Range" in headers else 200)
