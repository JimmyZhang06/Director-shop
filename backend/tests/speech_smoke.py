"""Verify speech normalization, provider HTTP contracts and model usage."""

import json
import os
import wave
from datetime import timedelta
from io import BytesIO
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.providers import encrypt
from app import speech
from app.config import FRONTEND_ORIGIN
from app.db import engine
from app.main import app
from app.models import AIInvocation, AIAccessPolicy, AIModel, AIRoute, LoginSession, Membership, Provider, User, Workspace, now
from app.security import COOKIE, digest


def account(db):
    token = uuid4().hex
    user = User(email=f"{token}@example.com", password_hash="test-only", verified_at=now())
    db.add(user)
    db.flush()
    db.add(LoginSession(digest=digest(token), user_id=user.id, expires_at=now() + timedelta(minutes=15)))
    return user, TestClient(app, cookies={COOKIE: token}, headers={"Origin": FRONTEND_ORIGIN})


def main():
    with Session(engine) as db, db.begin():
        user, owner = account(db)
        user.platform_role = "platform_super_admin"
        viewer, reader = account(db)
        _, outsider = account(db)
        workspace = Workspace(name="Agent smoke")
        provider = Provider(name=f"Agent mock {uuid4().hex}", kind="mock", enabled=True, timeout_seconds=2)
        db.add_all([workspace, provider])
        db.flush()
        db.add_all([Membership(workspace_id=workspace.id, user_id=user.id, role="creator"),
                    Membership(workspace_id=workspace.id, user_id=viewer.id, role="viewer")])
        model = AIModel(provider_id=provider.id, label="Agent smoke", model_id="mock-director",
                        capability="llm.chat", parameters={}, enabled=True)
        db.add(model)
        db.flush()
        db.merge(AIRoute(capability="llm.chat", primary_model_id=model.id))
        db.merge(AIAccessPolicy(capability="llm.chat", role="creator", daily_limit=10))
        compatible = Provider(name=f"Speech {uuid4().hex}", kind="openai_compatible",
                              base_url="https://api.openai.com/v1", encrypted_key=encrypt("speech-fixture"),
                              timeout_seconds=2, enabled=True)
        db.add(compatible)
        db.flush()
        for cap, name in [("speech.stt", "mock-stt"), ("speech.tts", "mock-tts")]:
            item = AIModel(provider_id=compatible.id, model_id=name, label=name, capability=cap,
                           parameters={}, enabled=True)
            db.add(item)
            db.flush()
            db.merge(AIRoute(capability=cap, primary_model_id=item.id))
            db.merge(AIAccessPolicy(capability=cap, role="creator", daily_limit=1))
        workspace_id = workspace.id

    shot = {"id": "s1", "role": "开场", "duration": 4, "shotSize": "近景", "cameraMotion": "慢慢推进",
            "transition": "切", "lighting": "自然光", "script": "", "prompt": "",
            "image": "cafe", "altImage": "cafe"}
    created = owner.post(f"/api/v1/workspaces/{workspace_id}/projects",
                         json={"preset": "cafe", "title": "Legacy format", "shots": [shot, {**shot, "id": "s2"}]})
    assert created.status_code == 201, created.text
    project_id = created.json()["id"]
    endpoint = "/api/v1/speech/transcriptions?project_id=" + project_id
    synthesis = "/api/v1/speech/synthesis"
    pcm = BytesIO()
    with wave.open(pcm, "wb") as file:
        file.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        file.writeframes(bytes(16000))
    content = pcm.getvalue()
    assert outsider.post(endpoint, content=content).status_code == 404
    assert reader.post(endpoint, content=content).status_code == 403
    assert owner.post(endpoint, content=b"not audio").status_code == 422
    mp3 = b"ID3fixture"

    def respond(request):
        assert request.headers["Authorization"] == "Bearer speech-fixture"
        if request.url.path.endswith("/transcriptions"):
            assert b'audio/wav' in request.content and b'RIFF' in request.content
            return httpx.Response(200, json={"text": "把第 2 镜改为 5 秒"})
        assert request.url.path.endswith("/speech")
        body = json.loads(request.content)
        assert body["response_format"] == "mp3" and body["voice"] == "alloy"
        return httpx.Response(200, content=mp3)

    real = httpx.Client
    with patch.object(speech.httpx, "Client", side_effect=lambda **kw: real(transport=httpx.MockTransport(respond), **kw)):
        result = owner.post(endpoint, content=content)
        assert result.status_code == 200, result.text
        assert result.json() == {"text": "把第 2 镜改为 5 秒", "mock": False}
        assert owner.post(endpoint, content=content).status_code == 429
        result = owner.post(synthesis, json={"project_id": project_id, "text": "好的"})
        assert result.status_code == 200 and result.content == mp3
        assert result.headers["content-type"] == "audio/mpeg"
        assert owner.post(synthesis, json={"project_id": project_id, "text": "再次播放"}).status_code == 429
    with Session(engine) as db:
        from sqlalchemy import select
        events = db.scalars(select(AIInvocation).where(AIInvocation.capability.in_(("speech.stt", "speech.tts")))).all()
        assert len(events) == 2 and all(event.succeeded for event in events)

    def respond_deepseek(request):
        assert request.url.host == "api.deepseek.com"
        assert request.headers["Authorization"] == "Bearer deepseek-fixture"
        if request.url.path == "/v1/tools/asr":
            assert b'name="file"' in request.content and b'RIFF' in request.content
            assert b'name="model"' not in request.content and b'name="response_format"' not in request.content
            return httpx.Response(200, json={"text": "你好", "duration_ms": 500})
        assert request.url.path == "/v1/tools/tts"
        assert json.loads(request.content) == {"text": "你好", "voice_id": "tide", "format": "wav"}
        return httpx.Response(200, content=content, headers={"content-type": "audio/wav"})

    with patch.dict(os.environ, {"AI_PROVIDER_ORIGINS": "https://api.openai.com,https://api.deepseek.com"}):
        response = owner.post("/api/v1/admin/providers", json={
            "name": f"DeepSeek {uuid4().hex}", "kind": "openai_compatible",
            "base_url": "https://api.deepseek.com/v1", "api_key": "deepseek-fixture",
        })
        assert response.status_code == 201, response.text
        provider = response.json()
        options = {"speech.stt": "deepseek-asr", "speech.tts": "deepseek-tts"}
        assert provider["native_speech_models"] == options
        for capability, name in options.items():
            model_data = {"provider_id": provider["id"], "model_id": name, "label": name, "capability": capability}
            assert owner.post("/api/v1/admin/models", json={**model_data, "model_id": "wrong-model"}).status_code == 422
            if capability == "speech.tts":
                assert owner.post("/api/v1/admin/models", json={**model_data, "parameters": {"voice": "alloy"}}).status_code == 422
                model_data["parameters"] = {"voice": "tide"}
            model = owner.post("/api/v1/admin/models", json=model_data)
            assert model.status_code == 201, model.text
            assert owner.put(f"/api/v1/admin/routes/{capability}", json={"primary_model_id": model.json()["id"]}).status_code == 200
            assert owner.put(f"/api/v1/admin/policies/{capability}/creator", json={"daily_limit": 2}).status_code == 200
        with patch.object(speech.httpx, "Client", side_effect=lambda **kw: real(transport=httpx.MockTransport(respond_deepseek), **kw)):
            result = owner.post(endpoint, content=content)
            assert result.status_code == 200 and result.json() == {"text": "你好", "mock": False}
            result = owner.post(synthesis, json={"project_id": project_id, "text": "你好"})
            assert result.status_code == 200 and result.content == content
            assert result.headers["content-type"] == "audio/wav"
    print("Speech normalization, OpenAI-compatible and DeepSeek contracts, quota, project access and telemetry passed.")


if __name__ == "__main__":
    main()
