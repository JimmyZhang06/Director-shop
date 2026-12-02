"""Check keyframe queues and their review gate with an isolated database."""

import json
from io import BytesIO
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from PIL import Image

from app import image_provider, image_worker, video_provider, video_worker
from app.config import FRONTEND_ORIGIN
from app.db import engine
from app.main import app
from app.models import Asset, AIAccessPolicy, AIModel, AIRoute, LoginSession, Membership, Provider, User, ImageJob, Workspace, now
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
        text_model = AIModel(provider_id=provider.id, label="Flux test", model_id=image_provider.TEXT_MODEL,
                            capability="image.generate", parameters={}, enabled=True)
        ref_model = AIModel(provider_id=provider.id, label="Flux reference", model_id=image_provider.REFERENCE_MODEL,
                           capability="image.generate", parameters={}, enabled=True)
        motion = AIModel(provider_id=provider.id, label="Kling image", model_id=video_provider.IMAGE_MODEL,
                         capability="video.generate", parameters={}, enabled=True)
        db.add_all([text_model, ref_model, motion])
        db.flush()
        db.merge(AIRoute(capability="video.generate", primary_model_id=model.id, fallback_model_id=motion.id))
        db.merge(AIRoute(capability="image.generate", primary_model_id=text_model.id, fallback_model_id=ref_model.id))
        db.merge(AIAccessPolicy(capability="image.generate", role="creator", daily_limit=1))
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

    project_id = response.json()["id"]
    path = f"/api/v1/projects/{project_id}"
    buffer = BytesIO()
    Image.new("RGB", (72, 128)).save(buffer, format="JPEG")
    image = buffer.getvalue()
    sample = author.post(f"/api/v1/workspaces/{workspace_id}/assets?kind=product_image&name=product.jpg", content=image)
    assert sample.status_code == 201, sample.text
    source = sample.json()["id"]
    payload = {"shot_id": "s1", "request_key": str(uuid4()), "expected_revision": 1, "confirmed": True,
               "source_asset_id": source}
    image_id = None
    try:
        assert outsider.get(path + "/images").status_code == 404
        assert reader.post(path + "/images", json=payload).status_code == 403
        response = author.post(path + "/images", json=payload)
        assert response.status_code == 202, response.text
        job = response.json()
        assert author.post(path + "/images", json=payload).json()["id"] == job["id"]
        assert author.post(path + "/images", json={**payload, "request_key": str(uuid4())}).status_code == 429
        media = "https://v3b.fal.media/files/demo/keyframe.jpg"

        def respond(request):
            if str(request.url) == media:
                return httpx.Response(200, content=image)
            assert request.headers["Authorization"] == "Key test-only-no-network"
            if request.method == "POST":
                assert str(request.url) == f"{video_provider.QUEUE}/{image_provider.REFERENCE_MODEL}"
                body = json.loads(request.content)
                assert body["aspect_ratio"] == "9:16" and body["image_url"].startswith("data:image/jpeg;base64,")
                return httpx.Response(200, json={"request_id": "image-task"})
            if request.url.path.endswith("/status"):
                return httpx.Response(200, json={"status": "COMPLETED"})
            return httpx.Response(200, json={"images": [{"url": media}], "has_nsfw_concepts": [False]})

        real_client = httpx.Client
        with patch.object(video_provider.httpx, "Client",
                          side_effect=lambda **kw: real_client(transport=httpx.MockTransport(respond), **kw)):
            assert image_worker.step()
            with Session(engine) as db, db.begin():
                stored = db.get(ImageJob, UUID(job["id"]))
                assert stored.status == "processing"
                stored.next_poll = now()
            assert image_worker.step()
        job = reader.get(path + "/images").json()[0]
        image_id = job["asset_id"]
        assert job["status"] == "completed" and image_id
        video = {key: value for key, value in payload.items() if key != "source_asset_id"}
        video["keyframe_asset_id"] = image_id
        assert author.post(path + "/videos", json=video).status_code == 409
        review_url = path + "/images/" + job["id"] + "/review"
        assert reader.put(review_url, json={"review": "approved"}).status_code == 403
        assert author.put(review_url, json={"review": "rejected"}).status_code == 200
        assert author.post(path + "/videos", json=video).status_code == 409
        assert author.put(review_url, json={"review": "approved"}).status_code == 200
        response = author.post(path + "/videos", json={**video, "duration_seconds": 7})
        assert response.status_code == 202, response.text
        assert response.json()["duration_seconds"] == 7

        def check_video(request):
            assert str(request.url) == f"{video_provider.QUEUE}/{video_provider.IMAGE_MODEL}"
            data = json.loads(request.content)
            assert data["duration"] == "7" and "aspect_ratio" not in data
            assert data["start_image_url"].startswith("data:image/jpeg;base64,")
            return httpx.Response(200, json={"request_id": "reviewed-video-task"})

        with patch.object(video_provider.httpx, "Client",
                          side_effect=lambda **kw: real_client(transport=httpx.MockTransport(check_video), **kw)):
            assert video_worker.step()
        assert reader.get(path + "/videos").json()[0]["status"] == "processing"
    finally:
        with Session(engine) as db:
            for asset_id in filter(None, (source, image_id)):
                remove(db.get(Asset, UUID(asset_id)).storage_key)
    print("Keyframe queue, product reference, storage, review and video eligibility passed.")


if __name__ == "__main__":
    main()
