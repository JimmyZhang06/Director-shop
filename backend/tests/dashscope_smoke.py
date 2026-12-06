"""Verify Model Studio routing, pending keys and worker protocols without billable calls."""

import base64
import json
import os
from io import BytesIO
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
from cryptography.fernet import Fernet
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import dashscope_media, image_worker, video_worker
from app.configure_dashscope import PROVIDER_NAME, configure
from app.db import engine
from app.media_models import DASHSCOPE_IMAGE, DASHSCOPE_IMAGE_VIDEO, DASHSCOPE_KIND, DASHSCOPE_ORIGIN, DASHSCOPE_TEXT_VIDEO
from app.models import AIAccessPolicy, Asset, ImageJob, Membership, Provider, VideoJob, Workspace, now
from app.providers import GenerationRejected
from tests.planner_smoke import account


def checked(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def main():
    with Session(engine) as db, db.begin():
        assert configure(db) is False
        assert configure(db) is False
        provider = db.scalar(select(Provider).where(Provider.name == PROVIDER_NAME))
        provider_id = provider.id
        user, client = account(db)
        user.platform_role = "platform_super_admin"
        workspace = Workspace(name="DashScope smoke")
        db.add(workspace)
        db.flush()
        user_id, workspace_id = user.id, workspace.id
        db.add(Membership(workspace_id=workspace_id, user_id=user_id, role="workspace_owner"))
        for capability in ("image.generate", "video.generate"):
            db.merge(AIAccessPolicy(capability=capability, role="workspace_owner", daily_limit=10))

    shot = {"id": "s1", "role": "开场", "duration": 4, "shotSize": "近景", "cameraMotion": "温柔定格",
            "transition": "切", "lighting": "窗光", "script": "", "prompt": "白杯置于窗边", "image": "cafe", "altImage": "cafe"}
    project = checked(client.post(f"/api/v1/workspaces/{workspace_id}/projects",
                                  json={"title": "百炼测试", "preset": "cafe", "shots": [shot]}), 201)
    path = f"/api/v1/projects/{project['id']}"
    waiting = checked(client.get(path + "/media-availability"))
    assert all(not mode["available"] and "API Key" in mode["reason"] for mode in waiting.values())
    options = checked(client.get("/api/v1/admin/provider-options"))
    assert options["dashscope_models"]["image.generate"] == [DASHSCOPE_IMAGE]
    provider_path = f"/api/v1/admin/providers/{provider_id}"
    connection = {"name": PROVIDER_NAME, "kind": DASHSCOPE_KIND, "base_url": DASHSCOPE_ORIGIN,
                  "api_key": "integration-fixture-key", "timeout_seconds": 25, "enabled": True}
    checked(client.put(provider_path, json={**connection, "base_url": "https://invalid.example"}), 422)

    png = BytesIO()
    Image.new("RGBA", (24, 32), (40, 20, 30, 120)).save(png, format="PNG")
    reference_data = png.getvalue()
    mp4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 40
    objects = {"fixture/reference": reference_data}
    with Session(engine) as db, db.begin():
        reference = Asset(workspace_id=workspace_id, created_by=user_id, kind="product_image", name="商品参考图",
                          storage_key="fixture/reference", mime_type="image/png", file_size=len(reference_data))
        db.add(reference)
        db.flush()
        reference_id = str(reference.id)

    requests = []
    task_count = {}
    tasks = {}
    result_host = "dashscope-result-bj.oss-cn-beijing.aliyuncs.com"

    def mock(request):
        if request.url.host == result_host:
            assert "Authorization" not in request.headers
            return httpx.Response(200, content=mp4 if request.url.path == "/video.mp4" else reference_data)
        assert request.url.host == "dashscope.aliyuncs.com"
        assert request.headers["Authorization"] == "Bearer integration-fixture-key"
        if request.method == "POST":
            assert request.headers["X-DashScope-Async"] == "enable"
            data = json.loads(request.content)
            requests.append(data)
            task = str(uuid4())
            tasks[task] = data["model"]
            assert request.url.path == ("/api/v1/services/aigc/image-generation/generation" if data["model"] == DASHSCOPE_IMAGE
                                        else "/api/v1/services/aigc/video-generation/video-synthesis")
            return httpx.Response(200, json={"output": {"task_id": task, "task_status": "PENDING"}})
        assert request.url.path.startswith("/api/v1/tasks/")
        task = request.url.path.rsplit("/", 1)[1]
        task_count[task] = task_count.get(task, 0) + 1
        if task_count[task] == 1:
            return httpx.Response(200, json={"output": {"task_status": "RUNNING"}})
        output = ({"choices": [{"message": {"content": [{"type": "image", "image": f"https://{result_host}/image.png?Expires=1"}]}}]}
                  if tasks[task] == DASHSCOPE_IMAGE else {"video_url": f"https://{result_host}/video.mp4?Expires=1"})
        return httpx.Response(200, json={"output": {"task_status": "SUCCEEDED", **output}})

    original_client = httpx.Client

    def work(step, job, job_id):
        with patch("app.dashscope_media.httpx.Client", side_effect=lambda **kw: original_client(transport=httpx.MockTransport(mock), **kw)), \
             patch("app.object_storage.get", side_effect=lambda key: BytesIO(objects[key])), \
             patch("app.object_storage.put", side_effect=lambda key, data, mime: objects.update({key: data})):
            for expected in ("processing", "processing", "completed"):
                with Session(engine) as db, db.begin():
                    db.get(job, UUID(job_id)).next_poll = now()
                assert step()
                with Session(engine) as db:
                    assert db.get(job, UUID(job_id)).status == expected

    base = {"confirmed": True, "shot_id": "s1", "expected_revision": project["revision"]}
    with patch.dict(os.environ, {"CREDENTIAL_ENCRYPTION_KEY": Fernet.generate_key().decode("ascii")}):
        edited = checked(client.put(provider_path, json=connection))
        assert edited["available"] and edited["key_mask"] and "api_key" not in edited
        assert all(mode["available"] for mode in checked(client.get(path + "/media-availability")).values())
        frame = checked(client.post(path + "/images", json={**base, "source_asset_id": reference_id, "request_key": str(uuid4())}), 202)
        work(image_worker.step, ImageJob, frame["id"])
        approved = checked(client.put(path + f"/images/{frame['id']}/review", json={"review": "approved"}))
        with_image = checked(client.post(path + "/videos", json={**base, "keyframe_asset_id": approved["asset_id"],
                                                                 "duration_seconds": 4, "request_key": str(uuid4())}), 202)
        work(video_worker.step, VideoJob, with_image["id"])
        text_only = checked(client.post(path + "/videos", json={**base, "aspect_ratio": "1:1", "duration_seconds": 7,
                                                                 "request_key": str(uuid4())}), 202)
        work(video_worker.step, VideoJob, text_only["id"])

    assert [item["model"] for item in requests] == [DASHSCOPE_IMAGE, DASHSCOPE_IMAGE_VIDEO, DASHSCOPE_TEXT_VIDEO]
    assert requests[0]["parameters"]["size"] == "720*1280"
    reference = requests[0]["input"]["messages"][0]["content"][0]["image"]
    first_frame = requests[1]["input"]["img_url"]
    for encoded in (reference, first_frame):
        assert encoded.startswith("data:image/jpeg;base64,")
        with Image.open(BytesIO(base64.b64decode(encoded.split(",", 1)[1]))) as image:
            assert min(image.size) >= 240 and image.mode == "RGB"
    assert requests[1]["parameters"]["duration"] == 4
    assert requests[2]["parameters"]["size"] == "960*960" and requests[2]["parameters"]["duration"] == 7
    clips = checked(client.get(path + "/videos"))
    assert all(clip["asset_id"] and clip["video_url"] is None for clip in clips)
    try:
        dashscope_media.media_url("https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com.example.test/video.mp4")
    except GenerationRejected:
        pass
    else:
        raise AssertionError("Unexpected result host was accepted")
    print("Model Studio pending key, three generation modes, private references and archived media passed.")


if __name__ == "__main__":
    main()
