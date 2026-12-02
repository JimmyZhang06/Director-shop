"""Run in the API container on a dedicated dev stack with its worker stopped."""

import json
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import video_provider, video_worker
from app.config import FRONTEND_ORIGIN
from app.db import engine
from app.main import app
from app.models import Asset, AIAccessPolicy, AIModel, AIRoute, LoginSession, Membership, Provider, User, VideoJob, Workspace, now
from app.object_storage import remove
from app.providers import encrypt
from app.security import COOKIE, digest
from datetime import timedelta


def account(db):
    token = uuid4().hex
    user = User(email=f"{token}@example.com", password_hash="test-only", verified_at=now())
    db.add(user)
    db.flush()
    db.add(LoginSession(digest=digest(token), user_id=user.id, expires_at=now() + timedelta(minutes=15)))
    return user, token


def main():
    with Session(engine) as db, db.begin():
        owner, owner_token = account(db)
        viewer, viewer_token = account(db)
        _, outsider_token = account(db)
        workspace = Workspace(name="Video protocol test")
        provider = Provider(name=f"fal fixture {uuid4().hex[:8]}", kind="fal_video", base_url=video_provider.QUEUE,
                            encrypted_key=encrypt("test-only-no-network"), enabled=True, timeout_seconds=2)
        db.add_all([workspace, provider])
        db.flush()
        db.add_all([
            Membership(workspace_id=workspace.id, user_id=owner.id, role="creator"),
            Membership(workspace_id=workspace.id, user_id=viewer.id, role="viewer"),
        ])
        model = AIModel(provider_id=provider.id, label="Test Kling", model_id=video_provider.MODEL,
                        capability="video.generate", parameters={}, enabled=True)
        db.add(model)
        db.flush()
        db.merge(AIRoute(capability="video.generate", primary_model_id=model.id))
        db.merge(AIAccessPolicy(capability="video.generate", role="creator", daily_limit=1))
        workspace_id = workspace.id

    def client(token):
        return TestClient(app, cookies={COOKIE: token}, headers={"Origin": FRONTEND_ORIGIN})

    author, reader, outsider = (client(token) for token in (owner_token, viewer_token, outsider_token))
    shot = {"id": "s1", "role": "开场", "duration": 4, "shotSize": "近景", "cameraMotion": "慢慢推进",
            "transition": "切", "lighting": "自然光", "script": "", "prompt": "coffee steam",
            "image": "cafe", "altImage": "cafe"}
    response = author.post(f"/api/v1/workspaces/{workspace_id}/projects",
                           json={"preset": "cafe", "title": "Queue test", "shots": [shot]})
    assert response.status_code == 201, response.text
    path = f"/api/v1/projects/{response.json()['id']}/videos"
    payload = {"shot_id": "s1", "request_key": str(uuid4()), "expected_revision": 1, "confirmed": True}
    assert outsider.get(path).status_code == 404
    assert reader.get(path).status_code == 200
    assert reader.post(path, json=payload).status_code == 403
    assert author.post(path, json={**payload, "confirmed": False}).status_code == 422
    assert author.post(path, json={**payload, "expected_revision": 2}).status_code == 409
    created = author.post(path, json=payload)
    assert created.status_code == 202, created.text
    job = created.json()
    assert job["status"] == "queued"
    assert author.post(path, json=payload).json()["id"] == job["id"]
    assert author.post(path, json={**payload, "request_key": str(uuid4())}).status_code == 429

    calls = []
    media = "https://v3b.fal.media/files/demo/output.mp4"

    def respond(request):
        calls.append(request)
        if str(request.url) == media:
            return httpx.Response(200, content=b"\0\0\0\x18ftypmp42" + bytes(32))
        assert request.headers["Authorization"] == "Key test-only-no-network"
        if request.method == "POST":
            assert str(request.url) == f"{video_provider.QUEUE}/{video_provider.MODEL}"
            data = json.loads(request.content)
            assert data["duration"] == "5" and data["aspect_ratio"] == "9:16"
            assert data["enable_safety_checker"] is True and data["generate_audio"] is False
            assert "coffee steam" in data["prompt"]
            return httpx.Response(200, json={"request_id": "test-request-01"})
        if request.url.path.endswith("/status"):
            return httpx.Response(200, json={"status": "COMPLETED"})
        assert str(request.url) == f"{video_provider.REQUESTS}/test-request-01"
        return httpx.Response(200, json={"video": {"url": media}})

    real_client = httpx.Client
    with patch.object(video_provider.httpx, "Client",
                      side_effect=lambda **kwargs: real_client(transport=httpx.MockTransport(respond), **kwargs)):
        assert video_worker.step()
        assert author.get(path).json()[0]["status"] == "processing"
        with Session(engine) as db, db.begin():
            stored = db.scalar(select(VideoJob).where(VideoJob.project_id == response.json()["id"]))
            stored.next_poll = now()
        assert video_worker.step()
    result = reader.get(path).json()[0]
    assert result["status"] == "completed" and result["video_url"] == media
    assert [call.method for call in calls] == ["POST", "GET", "GET", "GET"]
    assert result["asset_id"]
    with Session(engine) as db:
        asset = db.get(Asset, UUID(result["asset_id"]))
        assert asset.kind == "generated_video"
        remove(asset.storage_key)
    print("Video API, role/quota, idempotency, worker and fal HTTP contract passed.")


if __name__ == "__main__":
    main()
