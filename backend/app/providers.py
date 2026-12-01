import json
import os
import re
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from .models import AIModel, AIRoute, Provider
from .storyboards import AgentReply


def cipher():
    try:
        return Fernet(os.environ.get("CREDENTIAL_ENCRYPTION_KEY", ""))
    except (ValueError, TypeError):
        raise HTTPException(503, "服务商密钥加密尚未配置") from None


def encrypt(value):
    return cipher().encrypt(value.encode()).decode()


def permitted_url(value):
    approved_origins = set(os.environ.get("AI_PROVIDER_ORIGINS", "https://api.openai.com").split(","))
    try:
        parsed = urlsplit(value)
    except ValueError:
        raise HTTPException(422, "服务商地址无效") from None
    origin = f"https://{parsed.netloc.lower()}"
    if (
        parsed.scheme != "https"
        or origin not in approved_origins
        or parsed.username is not None
        or parsed.query
        or parsed.fragment
        or not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)*/?", parsed.path)
    ):
        raise HTTPException(422, "服务商地址必须使用已批准的 HTTPS 来源及路径")
    return origin + parsed.path.rstrip("/")


class ProviderError(Exception):
    pass


class MockAdapter:
    def chat(self, provider, model, messages, shots):
        text = messages[-1]["content"]
        target = re.search(r"第\s*(\d+)\s*镜", text)
        duration = re.search(r"(\d+)\s*秒", text)
        index = int(target[1]) - 1 if target and len(target[1]) < 4 else -1
        if 0 <= index < len(shots) and duration and duration[1] in {"2", "3", "4", "5", "6", "7", "8"}:
            return AgentReply.model_validate({
                "message": f"已将第 {index + 1} 镜调整为 {duration[1]} 秒。",
                "operations": [{"op": "update_shot", "shot_id": shots[index]["id"],
                                "changes": {"duration": int(duration[1])}}],
            })
        return AgentReply(message="开发测试支持调整指定镜头时长，例如「把第 2 镜改为 5 秒」。", operations=[])


    def check(self, provider):
        return True


class OpenAICompatibleAdapter:
    def chat(self, provider, model, messages, shots):
        url = permitted_url(provider.base_url)
        system = (
            "你是短视频分镜导演。只返回符合以下 JSON Schema 的对象。"
            "只可修改已有镜头；每镜 2 到 8 秒，总时长不超过 120 秒。"
            "没有修改时返回空 operations。禁止声明已执行生成、上传等外部操作。\n"
            + json.dumps(AgentReply.model_json_schema(), ensure_ascii=False)
        )
        prompt = {"role": "system", "content": system}
        context = {"role": "user", "content": "当前分镜数据：" + json.dumps(shots, ensure_ascii=False)}
        request = {
            "model": model.model_id,
            "messages": [prompt, context, *messages],
            "response_format": {"type": "json_object"},
            "max_tokens": 2000,
        }
        temperature = model.parameters.get("temperature")
        if type(temperature) in (float, int) and 0 <= temperature <= 2:
            request["temperature"] = temperature
        max_tokens = model.parameters.get("max_tokens")
        if type(max_tokens) is int and 128 <= max_tokens <= 4096:
            request["max_tokens"] = max_tokens
        try:
            key = cipher().decrypt(provider.encrypted_key.encode()).decode()
            with httpx.Client(timeout=provider.timeout_seconds, trust_env=False) as client:
                with client.stream("POST", url + "/chat/completions", json=request,
                                   headers={"Authorization": "Bearer " + key}) as response:
                    response.raise_for_status()
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > 256_000:
                            raise ProviderError("provider response too large")
            content = json.loads(body)["choices"][0]["message"]["content"]
            return AgentReply.model_validate_json(content)
        except (InvalidToken, httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
            raise ProviderError("provider returned an invalid response") from exc

    def check(self, provider):
        url = permitted_url(provider.base_url)
        try:
            key = cipher().decrypt(provider.encrypted_key.encode()).decode()
            with httpx.Client(timeout=provider.timeout_seconds, trust_env=False) as client:
                with client.stream("GET", url + "/models", headers={"Authorization": "Bearer " + key}) as response:
                    return response.is_success
        except (InvalidToken, httpx.HTTPError, ValueError):
            return False


ADAPTERS = {"mock": MockAdapter(), "openai_compatible": OpenAICompatibleAdapter()}


def route_models(db, capability):
    route = db.get(AIRoute, capability)
    if route is None:
        raise HTTPException(503, "尚未配置服务路由")
    candidates = []
    for model_id in (route.primary_model_id, route.fallback_model_id):
        model = db.get(AIModel, model_id) if model_id else None
        if model and model.enabled and model.capability == capability:
            provider = db.get(Provider, model.provider_id)
            if provider.enabled:
                candidates.append((model, provider))
    if not candidates:
        raise HTTPException(503, "服务路由没有可用模型")
    return candidates
