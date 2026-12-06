"""fal Queue API adapter for Kling v3 Standard text-to-video."""

import re
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import InvalidToken

from . import dashscope_media
from .media_models import DASHSCOPE_KIND, FAL_IMAGE_VIDEO as IMAGE_MODEL, FAL_QUEUE as QUEUE, FAL_TEXT_VIDEO as MODEL
from .providers import GenerationRejected as VideoRejected, ProviderError, cipher

REQUESTS = QUEUE + "/fal-ai/kling-video/requests"


def call(provider, method, url, **kwargs):
    try:
        key = cipher().decrypt(provider.encrypted_key.encode()).decode()
        with httpx.Client(timeout=provider.timeout_seconds, trust_env=False, follow_redirects=False) as client:
            response = client.request(method, url, headers={"Authorization": "Key " + key}, **kwargs)
            response.raise_for_status()
            return response.json()
    except httpx.HTTPStatusError as exc:
        if 400 <= exc.response.status_code < 500 and exc.response.status_code != 429:
            raise VideoRejected("fal rejected the request") from exc
        raise ProviderError("fal request failed") from exc
    except (httpx.HTTPError, InvalidToken, ValueError) as exc:
        raise ProviderError("fal request failed") from exc


def submit(provider, prompt, *, model=MODEL, duration=5, aspect_ratio="9:16", image=None):
    if provider.kind == DASHSCOPE_KIND:
        return dashscope_media.submit_video(provider, prompt[:1500], model=model, duration=duration,
                                            aspect_ratio=aspect_ratio, image=image)
    payload = {"prompt": prompt, "duration": str(duration), "aspect_ratio": aspect_ratio,
               "generate_audio": False, "enable_safety_checker": True}
    if model == IMAGE_MODEL:
        if image is None:
            raise VideoRejected("reviewed keyframe unavailable")
        payload["start_image_url"] = image
        # Kling image-to-video inherits the input frame's aspect ratio.
        payload.pop("aspect_ratio")
    data = call(provider, "POST", f"{QUEUE}/{model}", json=payload)
    remote_id = data.get("request_id") if isinstance(data, dict) else None
    if not isinstance(remote_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", remote_id):
        raise ProviderError("invalid fal request id")
    return remote_id


def poll(provider, remote_id):
    if provider.kind == DASHSCOPE_KIND:
        return dashscope_media.poll_video(provider, remote_id)
    try:
        url = f"{REQUESTS}/{remote_id}"
        result = call(provider, "GET", url + "/status")
        status = result["status"]
        if status in {"IN_QUEUE", "IN_PROGRESS"}:
            return None
        if status != "COMPLETED":
            raise ProviderError("unknown fal status")
        if result.get("error"):
            raise VideoRejected("fal reported a failed video")
        video = call(provider, "GET", url)["video"]["url"]
        parsed = urlsplit(video)
        fal_media = parsed.hostname and parsed.hostname.endswith(".fal.media")
        fal_storage = parsed.hostname == "storage.googleapis.com" and parsed.path.startswith("/falserverless/")
        if (parsed.scheme != "https" or not (fal_media or fal_storage)
                or parsed.netloc != parsed.hostname or len(video) > 4096):
            raise ProviderError("invalid fal media URL")
        return video
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise ProviderError("invalid fal result") from exc
