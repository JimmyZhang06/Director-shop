import base64
import re
from urllib.parse import urlsplit

import httpx

from . import object_storage
from .assets import STORE_ERRORS
from .providers import ProviderError
from .video_provider import QUEUE, VideoRejected, call

TEXT_MODEL = "fal-ai/flux-pro/kontext/text-to-image"
REFERENCE_MODEL = "fal-ai/flux-pro/kontext"
IMAGE_MODELS = {TEXT_MODEL, REFERENCE_MODEL}


def image_data(asset):
    try:
        with object_storage.get(asset.storage_key) as body:
            data = body.read(8 * 1024**2 + 1)
        if len(data) > 8 * 1024**2:
            raise ProviderError("reference image too large")
        return f"data:{asset.mime_type};base64,{base64.b64encode(data).decode('ascii')}"
    except STORE_ERRORS as exc:
        raise ProviderError("reference image unavailable") from exc


def submit(provider, job, asset):
    payload = {"prompt": job.prompt, "aspect_ratio": "9:16", "num_images": 1,
               "output_format": "jpeg", "safety_tolerance": "2"}
    if asset:
        payload["image_url"] = image_data(asset)
    data = call(provider, "POST", f"{QUEUE}/{job.model_path}", json=payload)
    remote = data.get("request_id") if isinstance(data, dict) else None
    if not isinstance(remote, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", remote):
        raise ProviderError("invalid image request ID")
    return remote


def download_media(url, maximum):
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
        raise ProviderError("cannot download fal media") from exc


def poll(provider, remote_id):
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
