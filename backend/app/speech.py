from time import monotonic
import logging
import subprocess
from typing import Annotated
from uuid import UUID

import httpx
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, HTTPException, Request, Response
from imageio_ffmpeg import get_ffmpeg_exe
from pydantic import BaseModel, StringConstraints
from starlette.concurrency import run_in_threadpool

from .telemetry import observe
from .project_store import CREATORS, project_access
from .providers import DEEPSEEK_ORIGIN, ProviderError, cipher, native_speech_models, permitted_url, route_models
from .quotas import reserve_capability
from .security import CurrentUser, Db, limit

router = APIRouter(prefix="/speech", tags=["speech"])
log = logging.getLogger("uvicorn.error")
MOCK_TRANSCRIPT = "把第 2 镜改为 5 秒"
MAX_AUDIO = 8 * 1024**2


class SynthesisInput(BaseModel):
    project_id: UUID
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


def normalize_audio(data):
    if data.startswith(b"\x1aE\xdf\xa3"):
        container = "matroska"
    elif data[4:8] == b"ftyp":
        container = "mov"
    elif data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        container = "wav"
    else:
        raise HTTPException(422, "录音须为 WebM、MP4 或 WAV")
    try:
        result = subprocess.run(
            [get_ffmpeg_exe(), "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe",
             "-threads", "1", "-f", container, "-i", "pipe:0", "-map", "0:a:0", "-t", "61",
             "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"],
            input=data, capture_output=True, timeout=15, check=True,
        )
    except (OSError, subprocess.SubprocessError):
        raise HTTPException(422, "无法读取录音，请重录或改用文字") from None
    if not 100 < len(result.stdout) <= 60 * 32000 + 128:
        raise HTTPException(422, "录音须为 60 秒以内的有效音频")
    return result.stdout


def read_synthesis(client, url, headers, data, wav):
    with client.stream("POST", url, headers=headers, json=data) as response:
        response.raise_for_status()
        audio = bytearray()
        for chunk in response.iter_bytes():
            audio.extend(chunk)
            if len(audio) > MAX_AUDIO:
                raise ProviderError("speech result too large")
    if wav:
        if not (len(audio) > 44 and audio.startswith(b"RIFF") and audio[8:12] == b"WAVE"):
            raise ProviderError("invalid synthesized WAV")
        return bytes(audio), "audio/wav"
    if not (audio.startswith(b"ID3") or (len(audio) > 2 and audio[0] == 0xff and audio[1] & 0xe0 == 0xe0)):
        raise ProviderError("invalid synthesized MP3")
    return bytes(audio), "audio/mpeg"


def provider_call(provider, model, capability, value):
    if provider.kind == "mock":
        if capability == "speech.stt":
            return {"text": MOCK_TRANSCRIPT, "mock": True}
        raise ProviderError("Mock synthesis does not return audio")
    base = permitted_url(provider.base_url)
    deepseek = native_speech_models(provider).get(capability) == model.model_id
    try:
        key = cipher().decrypt(provider.encrypted_key.encode()).decode()
        with httpx.Client(timeout=provider.timeout_seconds, trust_env=False) as client:
            headers = {"Authorization": f"Bearer {key}"}
            if capability == "speech.stt":
                url = DEEPSEEK_ORIGIN + "/v1/tools/asr" if deepseek else base + "/audio/transcriptions"
                fields = {} if deepseek else {"model": model.model_id, "response_format": "json"}
                response = client.post(url, headers=headers,
                                       files={"file": ("recording.wav", value, "audio/wav")},
                                       data=fields)
                response.raise_for_status()
                text = response.json()["text"]
                if not isinstance(text, str) or not text.strip() or len(text.strip()) > 2000:
                    raise ProviderError("invalid transcript")
                return {"text": text.strip(), "mock": False}
            if deepseek:
                data = {"text": value, "voice_id": model.parameters.get("voice", "stella"), "format": "wav"}
                return read_synthesis(client, DEEPSEEK_ORIGIN + "/v1/tools/tts", headers, data, wav=True)
            data = {"model": model.model_id, "input": value,
                    "voice": model.parameters.get("voice", "alloy"), "response_format": "mp3"}
            return read_synthesis(client, base + "/audio/speech", headers, data, wav=False)
    except (httpx.HTTPError, InvalidToken, ValueError, TypeError, KeyError) as exc:
        raise ProviderError("speech provider failed") from exc


def authorize(db, project_id, user_id, capability):
    project, role = project_access(db, project_id, user_id, CREATORS)
    limit(capability, str(user_id), 15, 60)
    return project.workspace_id, role


def execute(db, project_id, user_id, capability, value, request_id):
    workspace_id, role = authorize(db, project_id, user_id, capability)
    candidates = route_models(db, capability)
    reserve_capability(db, workspace_id, user_id, role, capability)
    db.expunge_all()
    db.commit()
    for model, provider in candidates:
        started_at = monotonic()
        try:
            result = provider_call(provider, model, capability, value)
        except ProviderError:
            observe(capability, model.id, started_at, succeeded=False)
            log.info("speech status=failed capability=%s model_id=%s request_id=%s", capability, model.id, request_id)
            continue
        observe(capability, model.id, started_at, succeeded=True, result=result)
        project_access(db, project_id, user_id, CREATORS)
        log.info("speech status=succeeded capability=%s model_id=%s request_id=%s", capability, model.id, request_id)
        return result
    raise HTTPException(502, "语音服务暂不可用，可继续使用文字")


@router.post("/transcriptions")
async def transcribe(project_id: UUID, request: Request, user: CurrentUser, db: Db):
    def check_access():
        user_id = user.id
        project_access(db, project_id, user_id, CREATORS)
        db.rollback()
        return user_id

    user_id = await run_in_threadpool(check_access)
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_AUDIO:
            raise HTTPException(413, "录音文件超过 8 MB")
        data.extend(chunk)
    audio = await run_in_threadpool(normalize_audio, bytes(data))
    return await run_in_threadpool(execute, db, project_id, user_id, "speech.stt", audio, request.state.request_id)


@router.post("/synthesis", response_class=Response)
def synthesize(data: SynthesisInput, request: Request, user: CurrentUser, db: Db):
    audio, media_type = execute(db, data.project_id, user.id, "speech.tts", data.text, request.state.request_id)
    return Response(audio, media_type=media_type, headers={"X-Content-Type-Options": "nosniff"})
