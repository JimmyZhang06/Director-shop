"""Alibaba Cloud Model Studio asynchronous image and video APIs."""

import re
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import InvalidToken

from .media_models import DASHSCOPE_IMAGE, DASHSCOPE_IMAGE_VIDEO, DASHSCOPE_ORIGIN, DASHSCOPE_TEXT_VIDEO
from .providers import GenerationRejected, ProviderError, cipher

TASK_ID = re.compile(r"[a-zA-Z0-9_-]{1,100}")
RESULT_HOST = re.compile(r"dashscope-result-[a-z0-9-]+\.oss-(?:cn-[a-z0-9-]+|accelerate)\.aliyuncs\.com")
VIDEO_SIZES = {"9:16": "720*1280", "16:9": "1280*720", "1:1": "960*960"}


def call(provider, method, path, **kwargs):
    if provider.base_url != DASHSCOPE_ORIGIN or not provider.encrypted_key:
        raise GenerationRejected("DashScope connection is not configured")
    try:
        key = cipher().decrypt(provider.encrypted_key.encode()).decode()
        headers = {"Authorization": "Bearer " + key}
        if method == "POST":
            headers["X-DashScope-Async"] = "enable"
        with httpx.Client(timeout=provider.timeout_seconds, trust_env=False, follow_redirects=False) as client:
            response = client.request(method, DASHSCOPE_ORIGIN + "/api/v1" + path, headers=headers, **kwargs)
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPStatusError as exc:
        if 400 <= exc.response.status_code < 500 and exc.response.status_code != 429:
            raise GenerationRejected("DashScope rejected the request") from exc
        raise ProviderError("DashScope temporarily unavailable") from exc
    except (httpx.HTTPError, InvalidToken, ValueError) as exc:
        raise ProviderError("DashScope request failed") from exc
    if not isinstance(data, dict):
        raise ProviderError("invalid DashScope response")
    if data.get("code"):
        raise GenerationRejected("DashScope reported an error")
    output = data.get("output")
    if not isinstance(output, dict):
        raise ProviderError("invalid DashScope output")
    return output


def submit(provider, path, payload):
    output = call(provider, "POST", path, json=payload)
    remote_id = output.get("task_id")
    if not isinstance(remote_id, str) or not TASK_ID.fullmatch(remote_id):
        raise ProviderError("invalid DashScope task ID")
    return remote_id


def submit_video(provider, prompt, *, model, duration, aspect_ratio, image):
    inputs = {"prompt": prompt}
    options = {"duration": duration, "shot_type": "single", "prompt_extend": True}
    if model == DASHSCOPE_IMAGE_VIDEO and image:
        inputs["img_url"] = image
        options.update(resolution="720P", audio=False)
    elif model == DASHSCOPE_TEXT_VIDEO and not image and aspect_ratio in VIDEO_SIZES:
        options["size"] = VIDEO_SIZES[aspect_ratio]
    else:
        raise GenerationRejected("unsupported DashScope video model or input")
    return submit(provider, "/services/aigc/video-generation/video-synthesis",
                  {"model": model, "input": inputs, "parameters": options})


def submit_image(provider, model, prompt, image):
    if model != DASHSCOPE_IMAGE:
        raise GenerationRejected("unsupported DashScope image model")
    content = [{"text": prompt}]
    if image:
        content.insert(0, {"image": image})
    payload = {"model": model, "input": {"messages": [{"role": "user", "content": content}]},
               "parameters": {"size": "720*1280", "n": 1}}
    return submit(provider, "/services/aigc/image-generation/generation", payload)


def poll(provider, remote_id):
    if not remote_id or not TASK_ID.fullmatch(remote_id):
        raise GenerationRejected("invalid DashScope task ID")
    output = call(provider, "GET", f"/tasks/{remote_id}")
    status = output.get("task_status")
    if status in {"PENDING", "RUNNING"}:
        return None
    if status in {"FAILED", "CANCELED", "UNKNOWN"}:
        raise GenerationRejected("DashScope task did not complete")
    if status != "SUCCEEDED":
        raise ProviderError("unknown DashScope task status")
    return output


def media_url(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise GenerationRejected("invalid DashScope result URL")
    try:
        url = urlsplit(value)
    except ValueError as exc:
        raise GenerationRejected("invalid DashScope result URL") from exc
    if (url.scheme != "https" or not url.hostname or url.netloc != url.hostname
            or not RESULT_HOST.fullmatch(url.hostname) or not url.path or url.fragment):
        raise GenerationRejected("invalid DashScope result host")
    return value


def poll_video(provider, remote_id):
    output = poll(provider, remote_id)
    return media_url(output.get("video_url")) if output else None


def poll_image(provider, remote_id):
    output = poll(provider, remote_id)
    if output is None:
        return None
    try:
        image = next(part["image"] for choice in output["choices"] for part in choice["message"]["content"] if part.get("image"))
    except (KeyError, AttributeError, TypeError, StopIteration) as exc:
        raise GenerationRejected("DashScope did not return an image") from exc
    return media_url(image)
