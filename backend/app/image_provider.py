import base64
import re
from io import BytesIO
from urllib.parse import urlsplit

import httpx
from PIL import Image, ImageOps

from . import dashscope_media, object_storage
from .assets import STORE_ERRORS
from .media_models import DASHSCOPE_KIND, FAL_REFERENCE_IMAGE as REFERENCE_MODEL, FAL_TEXT_IMAGE as TEXT_MODEL
from .providers import ProviderError
from .video_provider import QUEUE, VideoRejected, call

IMAGE_MODELS = {TEXT_MODEL, REFERENCE_MODEL}


def image_data(asset, *, provider_kind="fal_video", portrait=False):
    try:
        with object_storage.get(asset.storage_key) as body:
            data = body.read(8 * 1024**2 + 1)
        if len(data) > 8 * 1024**2:
            raise ProviderError("reference image too large")
        mime = asset.mime_type
        if provider_kind == DASHSCOPE_KIND:
            with Image.open(BytesIO(data)) as source:
                oriented = ImageOps.exif_transpose(source).convert("RGBA")
                background = Image.new("RGB", oriented.size, "white")
                background.paste(oriented, mask=oriented.getchannel("A"))
                if portrait:
                    prepared = ImageOps.pad(background, (720, 1280), color="white")
                else:
                    prepared = background
                    prepared.thumbnail((1800, 1800))
                    if min(prepared.size) < 240:
                        canvas = Image.new("RGB", tuple(max(240, side) for side in prepared.size), "white")
                        canvas.paste(prepared, tuple((target - source) // 2 for target, source in zip(canvas.size, prepared.size)))
                        prepared = canvas
                buffer = BytesIO()
                prepared.save(buffer, "JPEG", quality=90, optimize=True)
                data, mime = buffer.getvalue(), "image/jpeg"
        return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"
    except STORE_ERRORS as exc:
        raise ProviderError("reference image unavailable") from exc
    except (OSError, Image.DecompressionBombError) as exc:
        raise VideoRejected("reference image cannot be decoded") from exc


def submit(provider, job, asset):
    if provider.kind == DASHSCOPE_KIND:
        reference = image_data(asset, provider_kind=provider.kind) if asset else None
        return dashscope_media.submit_image(provider, job.model_path, job.prompt, reference)
    payload = {"prompt": job.prompt, "aspect_ratio": "9:16", "num_images": 1,
               "output_format": "jpeg", "safety_tolerance": "2"}
    if asset:
        payload["image_url"] = image_data(asset)
    data = call(provider, "POST", f"{QUEUE}/{job.model_path}", json=payload)
    remote = data.get("request_id") if isinstance(data, dict) else None
    if not isinstance(remote, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", remote):
        raise ProviderError("invalid image request ID")
    return remote


def download_media(url, maximum, *, provider_kind="fal_video"):
    if provider_kind == DASHSCOPE_KIND:
        dashscope_media.media_url(url)
    else:
        parsed = urlsplit(url)
        fal_host = parsed.hostname == "fal.media" or (parsed.hostname and parsed.hostname.endswith(".fal.media"))
        gcs = parsed.hostname == "storage.googleapis.com" and parsed.path.startswith("/falserverless/")
        if parsed.scheme != "https" or not (fal_host or gcs) or parsed.netloc != parsed.hostname:
            raise VideoRejected("invalid fal media URL")
    try:
        with httpx.Client(timeout=20, follow_redirects=False, trust_env=False) as client:
            with client.stream("GET", url) as response:
                response.raise_for_status()
                data = bytearray()
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > maximum:
                        raise VideoRejected("media exceeds size limit")
                return bytes(data)
    except httpx.HTTPError as exc:
        raise ProviderError("cannot download generated media") from exc


def poll(provider, remote_id):
    if provider.kind == DASHSCOPE_KIND:
        result = dashscope_media.poll_image(provider, remote_id)
        return download_media(result, 8 * 1024**2, provider_kind=provider.kind) if result else None
    url = f"{QUEUE}/fal-ai/flux-pro/requests/{remote_id}"
    try:
        data = call(provider, "GET", url + "/status")
        if data["status"] in {"IN_QUEUE", "IN_PROGRESS"}:
            return None
        if data["status"] != "COMPLETED" or data.get("error"):
            raise VideoRejected("image generation failed")
        result = call(provider, "GET", url)
        if any(result.get("has_nsfw_concepts", [])):
            raise VideoRejected("image generation did not pass moderation")
        return download_media(result["images"][0]["url"], 8 * 1024**2)
    except (AttributeError, KeyError, IndexError, TypeError, ValueError) as exc:
        raise VideoRejected("invalid fal image result") from exc
