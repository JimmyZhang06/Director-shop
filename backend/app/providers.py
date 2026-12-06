import json
import os
import re
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from .agent.prompts import storyboard_prompt
from .media_models import DASHSCOPE_KIND, DASHSCOPE_ORIGIN
from .models import AIModel, AIRoute, Provider
from .storyboards import AgentReply


DEEPSEEK_ORIGIN = "https://api.deepseek.com"
DEEPSEEK_SPEECH_MODELS = {"speech.stt": "deepseek-asr", "speech.tts": "deepseek-tts"}
DEEPSEEK_VOICES = {"stella", "tide"}


def native_speech_models(provider):
    base_url = provider.base_url or ""
    if provider.kind == "openai_compatible" and (base_url == DEEPSEEK_ORIGIN or base_url.startswith(DEEPSEEK_ORIGIN + "/")):
        return DEEPSEEK_SPEECH_MODELS
    return {}


def cipher():
    try:
        return Fernet(os.environ.get("CREDENTIAL_ENCRYPTION_KEY", ""))
    except (ValueError, TypeError):
        raise HTTPException(503, "服务商密钥加密尚未配置") from None


def encrypt(value):
    return cipher().encrypt(value.encode()).decode()


def approved_origins():
    entries = os.environ.get("AI_PROVIDER_ORIGINS", "https://api.openai.com").split(",")
    return {entry.strip().rstrip("/").lower() for entry in entries if entry.strip()}


def permitted_url(value):
    if not value:
        raise HTTPException(422, "请提供服务商 HTTPS 地址")
    try:
        parsed = urlsplit(value.strip())
    except ValueError:
        raise HTTPException(422, "服务商地址无效") from None
    origin = f"https://{parsed.netloc.lower()}"
    if (
        parsed.scheme != "https"
        or parsed.username is not None
        or parsed.query
        or parsed.fragment
        or not re.fullmatch(r"(?:/[A-Za-z0-9_.-]+)*/?", parsed.path)
        or any(segment in {".", ".."} for segment in parsed.path.split("/"))
    ):
        raise HTTPException(422, "请填写 HTTPS 基础地址，地址不能包含凭据、查询参数或片段")
    if origin not in approved_origins():
        raise HTTPException(422, "该服务商来源尚未加入服务器白名单 AI_PROVIDER_ORIGINS")
    return origin + parsed.path.rstrip("/")


def available(provider):
    if not provider or not provider.enabled:
        return False
    if provider.kind == "mock":
        return True
    if not provider.encrypted_key:
        return False
    if provider.kind == DASHSCOPE_KIND:
        return provider.base_url == DASHSCOPE_ORIGIN
    if provider.kind == "openai_compatible":
        try:
            permitted_url(provider.base_url)
        except HTTPException:
            return False
    return True


class ProviderError(Exception):
    pass


class GenerationRejected(ProviderError):
    pass


class MockAdapter:
    def chat(self, provider, model, messages, shots):
        text = messages[-1]["content"]
        targets = re.findall(r"第\s*([0-9]{1,2})\s*镜", text)
        durations = re.findall(r"(?<![0-9.])([0-9]+)\s*秒", text)
        index = int(targets[0]) - 1 if len(targets) == 1 else -1
        if 0 <= index < len(shots) and len(durations) == 1 and durations[0] in {"2", "3", "4", "5", "6", "7", "8"}:
            return AgentReply.model_validate({
                "message": f"已将第 {index + 1} 镜调整为 {durations[0]} 秒。",
                "operations": [{"op": "update_shot", "shot_id": shots[index]["id"],
                                "changes": {"duration": int(durations[0])}}],
            })
        return AgentReply(message="你想把第几镜改为几秒？例如「把第 2 镜改为 5 秒」。", operations=[])


class OpenAICompatibleAdapter:
    def chat(self, provider, model, messages, shots):
        prompt = {"role": "system", "content": storyboard_prompt()}
        context = {"role": "user", "content": "当前分镜数据：" + json.dumps(shots, ensure_ascii=False)}
        request = {
            "model": model.model_id,
            "messages": [prompt, context, *messages],
            "response_format": {"type": "json_object"},
            "max_tokens": 2000,
        }
        return self.json_reply(provider, model, request, AgentReply)

    def json_reply(self, provider, model, request, schema):
        url = permitted_url(provider.base_url)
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
            payload = json.loads(body)
            content = payload["choices"][0]["message"]["content"]
            result = schema.model_validate_json(content)
            usage = payload.get("usage")
            tokens = usage.get("total_tokens") if isinstance(usage, dict) else None
            if type(tokens) is int and 0 <= tokens <= 10_000_000:
                result._provider_tokens = tokens
            return result
        except (InvalidToken, httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
            raise ProviderError("provider returned an invalid response") from exc

    def connection_error(self, provider):
        url = permitted_url(provider.base_url)
        if not provider.encrypted_key:
            return "请先保存 API Key"
        try:
            key = cipher().decrypt(provider.encrypted_key.encode()).decode()
            with httpx.Client(timeout=provider.timeout_seconds, trust_env=False) as client:
                with client.stream("GET", url + "/models", headers={"Authorization": "Bearer " + key}) as response:
                    status = response.status_code
                    if response.is_success:
                        return None
        except (InvalidToken, ValueError):
            return "存储的 API Key 无法读取，请重新输入后保存"
        except httpx.TimeoutException:
            return "连接服务商超时"
        except httpx.RequestError:
            return "服务器无法连接服务商，请检查网络和 HTTPS 地址"
        if status in (401, 403):
            return f"服务商拒绝认证（HTTP {status}），请检查 API Key 和访问权限"
        if status == 404:
            return "服务商未提供 /models，请检查基础地址和接口支持情况"
        return f"服务商返回 HTTP {status}"


ADAPTERS = {"mock": MockAdapter(), "openai_compatible": OpenAICompatibleAdapter()}


def configured_models(db, capability):
    route = db.get(AIRoute, capability)
    if not route:
        return
    for model_id in (route.primary_model_id, route.fallback_model_id):
        model = db.get(AIModel, model_id) if model_id else None
        if model and model.enabled and model.capability == capability:
            provider = db.get(Provider, model.provider_id)
            if provider and provider.enabled:
                yield model, provider


def route_models(db, capability):
    configured = list(configured_models(db, capability))
    candidates = [(model, provider) for model, provider in configured if available(provider)]
    if not candidates:
        if not configured and db.get(AIRoute, capability) is None:
            raise HTTPException(503, "尚未配置服务路由")
        raise HTTPException(503, "服务路由没有可用模型")
    return candidates
