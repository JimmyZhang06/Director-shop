"""Run against a dedicated database and Redis with the creation migration applied."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.creation import create_mock
from app.db import engine
from app.models import (AIAccessPolicy, AIModel, AIRoute, CapabilityUsage, ChatUsage, CreationRecord,
                        Membership, Project, Provider, VideoJob, Workspace, now)
from app.providers import ProviderError
from app.video_provider import MODEL
from tests.planner_smoke import account


def main():
    with Session(engine) as db, db.begin():
        user, owner = account(db)
        viewer, reader = account(db)
        _, outsider = account(db)
        workspace = Workspace(name="Creation smoke")
        provider = Provider(name=f"Creation mock {uuid4().hex}", kind="mock", enabled=True, timeout_seconds=2)
        db.add_all([workspace, provider])
        db.flush()
        workspace_id, actor_id, provider_id = workspace.id, user.id, provider.id
        db.add_all([Membership(workspace_id=workspace_id, user_id=user.id, role="workspace_owner"),
                    Membership(workspace_id=workspace_id, user_id=viewer.id, role="viewer")])
        model = AIModel(provider_id=provider.id, label="Creation smoke", model_id="mock-director",
                        capability="llm.chat", parameters={}, enabled=True)
        db.add(model)
        db.flush()
        db.merge(AIRoute(capability="llm.chat", primary_model_id=model.id))

    def check(response, status=200):
        assert response.status_code == status, response.text
        return response.json()

    start = f"/api/v1/workspaces/{workspace_id}/creation"
    workspace_path = f"/api/v1/workspaces/{workspace_id}"
    assert check(owner.get("/api/v1/auth/me"))["display_name"] is None
    check(owner.put("/api/v1/auth/me", json={"display_name": "   "}), 422)
    assert check(owner.put("/api/v1/auth/me", json={"display_name": " 小店导演 "}))["display_name"] == "小店导演"
    assert check(owner.get("/api/v1/auth/me"))["id"] == str(actor_id)
    assert check(reader.get("/api/v1/auth/me"))["display_name"] is None
    check(outsider.get(workspace_path + "/usage"), 404)
    payload = {"request_key": str(uuid4()), "idea": "清晨第一杯手冲"}
    check(reader.post(start, json=payload), 403)
    draft = check(owner.post(start, json=payload), 201)
    assert draft["storyboard"] is None and draft["records"] == []
    assert check(owner.post(start, json=payload), 201)["id"] == draft["id"]
    path = f"/api/v1/projects/{draft['id']}"
    flow = path + "/creation"
    check(outsider.get(flow), 404)
    assert check(reader.get(flow))["role"] == "viewer"
    assert check(owner.get(path))["versions"] == []

    def generate(kind, revision, **kwargs):
        return {"kind": kind, "expected_revision": revision, "request_key": str(uuid4()), **kwargs}

    initial = generate("script", 1)
    check(reader.post(flow + "/generate", json=initial), 403)
    check(owner.post(flow + "/generate", json=generate("text", 1)), 409)
    check(owner.post(flow + "/generate", json=initial), 403)
    with Session(engine) as db, db.begin():
        db.merge(AIAccessPolicy(capability="llm.chat", role="workspace_owner", daily_limit=12))

    named_payload = {"request_key": str(uuid4()), "title": "周末花束新品"}
    check(owner.post(start, json={"request_key": str(uuid4())}), 422)
    named = check(owner.post(start, json=named_payload), 201)
    assert named["id"] != draft["id"] and named["title"] == named_payload["title"]
    assert named["idea"] == "" and named["brief"] == {} and named["records"] == [] and named["storyboard"] is None
    named_flow = f"/api/v1/projects/{named['id']}/creation"
    assert check(owner.get(named_flow)) == named
    assert named["updated_at"]
    assert check(owner.get(workspace_path + "/projects"))[0]["id"] == named["id"]
    history_path = workspace_path + "/projects?history=true"
    removal_path = f"/api/v1/projects/{named['id']}/history"
    assert named["id"] in {item["id"] for item in check(reader.get(history_path))}
    check(outsider.delete(removal_path), 404)
    check(outsider.put(removal_path), 404)
    assert reader.delete(removal_path).status_code == 204
    assert reader.delete(removal_path).status_code == 204
    assert named["id"] not in {item["id"] for item in check(reader.get(history_path))}
    assert named["id"] in {item["id"] for item in check(owner.get(history_path))}
    assert named["id"] in {item["id"] for item in check(reader.get(workspace_path + "/projects"))}
    assert check(reader.get(named_flow))["id"] == named["id"]
    assert reader.put(removal_path).status_code == 204
    assert reader.put(removal_path).status_code == 204
    assert named["id"] in {item["id"] for item in check(reader.get(history_path))}
    with Session(engine) as db, db.begin():
        db.add_all([
            Project(workspace_id=workspace_id, title="旧项目", preset="cafe", revision=1, updated_at=None),
            VideoJob(project_id=UUID(named["id"]), workspace_id=workspace_id, user_id=actor_id,
                     request_key=uuid4(), version=1, shot_id="s1", prompt="", provider_id=provider_id, status="failed"),
            CapabilityUsage(workspace_id=workspace_id, user_id=actor_id, day=now().date(),
                            capability="image.generate", requests=2),
        ])
        db.merge(AIAccessPolicy(capability="image.generate", role="workspace_owner", daily_limit=1))
        db.merge(AIAccessPolicy(capability="video.generate", role="workspace_owner", daily_limit=4))
        db.flush()
        legacy = db.query(Project).filter_by(workspace_id=workspace_id, title="旧项目").one()
        legacy.updated_at = None
    listed = check(owner.get(workspace_path + "/projects"))
    assert listed[0]["id"] == named["id"] and listed[-1]["updated_at"] is None
    check(owner.post(named_flow + "/generate", json=generate("script", 1)), 422)
    first_idea = "给本周新到的绣球拍个短片"
    generated_named = check(owner.post(named_flow + "/generate", json=generate("script", 1, instruction=first_idea)))
    assert generated_named["idea"] == first_idea and generated_named["storyboard"] is None
    assert first_idea in generated_named["records"][0]["result"]["segments"][0]["voiceover"]
    usage = {item["capability"]: item for item in check(owner.get(workspace_path + "/usage"))["items"]}
    assert usage["llm.chat"]["used"] == 1 and usage["llm.chat"]["remaining"] == 11
    assert usage["video.generate"]["used"] == 1 and usage["video.generate"]["remaining"] == 3
    assert usage["image.generate"]["used"] == 2 and usage["image.generate"]["remaining"] == 0
    assert all(item["used"] == 0 for item in check(reader.get(workspace_path + "/usage"))["items"])
    assert check(owner.post(start, json=named_payload), 201)["id"] == named["id"]
    check(owner.post(start, json={**named_payload, "title": "这是另一个项目"}), 409)

    generated = check(owner.post(flow + "/generate", json=initial))
    assert generated["revision"] == check(owner.post(flow + "/generate", json=initial))["revision"] == 2
    script = generated["records"][-1]
    script["result"]["segments"][0]["voiceover"] = "从今天的第一杯手冲开始。"
    revised = check(owner.put(flow + f"/artifacts/{script['id']}", json={
        "expected_revision": 2, "request_key": str(uuid4()), "segments": script["result"]["segments"],
    }))["records"][-1]
    assert check(owner.post(flow + f"/artifacts/{revised['id']}/confirm", json={"expected_revision": 3}))[
        "confirmed_script_id"] == revised["id"]
    text = check(owner.post(flow + "/generate", json=generate("text", 4)))["records"][-1]
    assert text["source_script_id"] == revised["id"] and "第一杯手冲开始" in text["result"]["voiceover"]
    assert check(owner.get(flow))["storyboard"] is None
    board = check(owner.post(flow + "/generate", json=generate("storyboard", 5)))["records"][-1]
    assert len(board["result"]["shots"]) == 3
    confirm = flow + f"/artifacts/{board['id']}/confirm"
    check(owner.post(confirm, json={"expected_revision": 4}), 409)
    assert check(owner.post(confirm, json={"expected_revision": 6}))["storyboard"]["number"] == 7
    assert len(check(owner.get(path))["versions"]) == 1
    assert check(owner.post(confirm, json={"expected_revision": 6}))["revision"] == 7

    def update_concurrently(provider, model, kind, context):
        check(owner.put(flow + "/details", json={"expected_revision": 7, "title": "更新标题", "brief": {}}))
        return create_mock(kind, context)

    with patch("app.creation.generate_output", side_effect=update_concurrently):
        stale = check(owner.post(flow + "/generate", json=generate("storyboard", 7)))
    assert stale["title"] == "更新标题" and stale["records"][-1]["status"] == "stale"
    assert stale["storyboard"]["number"] == 7
    sample = {key: revised["result"][key] for key in ("message", "brief", "question", "options", "segments")}
    imported = check(owner.post(start, json={**payload, "request_key": str(uuid4()), "sample_script": sample}), 201)
    assert imported["records"][0]["result"]["sample"] and imported["storyboard"] is None

    started = Event()
    release = Event()
    waiting = generate("script", 2, instruction="稍微精简开场")
    usage_id = (workspace_id, actor_id, now().date())
    with Session(engine) as db:
        before = db.get(ChatUsage, usage_id).requests

    def delayed_model(provider, model, kind, context):
        started.set()
        assert release.wait(timeout=10)
        return create_mock(kind, context)

    with patch("app.creation.generate_output", side_effect=delayed_model) as model_call, ThreadPoolExecutor(1) as pool:
        original = pool.submit(owner.post, named_flow + "/generate", json=waiting)
        try:
            assert started.wait(timeout=10)
            assert check(owner.get(named_flow))["records"][-1]["status"] == "generating"
            assert check(owner.post(named_flow + "/generate", json=waiting))["records"][-1]["status"] == "generating"
            check(owner.post(named_flow + "/generate", json=generate("script", 2)), 409)
        finally:
            release.set()
        assert check(original.result(timeout=10))["records"][-1]["status"] == "ready"
        assert model_call.call_count == 1
    with Session(engine) as db:
        assert db.get(ChatUsage, usage_id).requests == before + 1

    failed = generate("script", 3, instruction="模拟模型失败")
    with patch("app.creation.generate_output", side_effect=ProviderError("test provider failure")):
        assert check(owner.post(named_flow + "/generate", json=failed))["records"][-1]["status"] == "failed"
    retried = check(owner.post(named_flow + "/generate", json=generate("script", 3, instruction=failed["instruction"])))
    assert retried["revision"] == 4 and retried["records"][-1]["status"] == "ready"

    expired = generate("script", 4, instruction="模拟迟到的结果")

    def result_after_expiry(provider, model, kind, context):
        with Session(engine) as db, db.begin():
            record = db.get(CreationRecord, (UUID(named["id"]), UUID(expired["request_key"])))
            record.created_at = now() - timedelta(minutes=4)
        visible = check(owner.get(named_flow))["records"]
        assert next(item for item in visible if item["id"] == expired["request_key"])["status"] == "expired"
        return create_mock(kind, context)

    with patch("app.creation.generate_output", side_effect=result_after_expiry):
        late = check(owner.post(named_flow + "/generate", json=expired))
    assert late["revision"] == 4
    expired_record = next(item for item in late["records"] if item["id"] == expired["request_key"])
    assert expired_record["status"] == "expired" and expired_record["result"] is None
    assert check(owner.post(named_flow + "/generate", json=expired))["revision"] == 4

    first_shot, second_shot = board["result"]["shots"][:2]
    prompt_edit = {"request_key": str(uuid4()), "expected_revision": 8, "shot_prompts": {
        "shot_id": second_shot["id"], "image_prompt": "第二镜使用窗边侧光", "video_prompt": "慢慢推进到产品细节",
    }}
    preview = check(owner.put(flow + f"/artifacts/{board['id']}", json=prompt_edit))
    manual = preview["records"][-1]
    assert manual["result"]["shots"][0] == first_shot
    assert manual["result"]["shots"][1]["image_prompt"] == prompt_edit["shot_prompts"]["image_prompt"]
    assert preview["storyboard"]["number"] == 7

    single_shot = generate("storyboard", 9, instruction="只改第二镜视频运镜",
                           source_script_id=revised["id"], base_artifact_id=manual["id"], shot_id=second_shot["id"])
    check(owner.post(flow + "/generate", json={**single_shot, "base_artifact_id": board["id"]}), 409)

    def also_changes_first(provider, model, kind, context):
        answer = create_mock(kind, context)
        answer.shots.insert(0, answer.shots[0].model_copy(update={"id": first_shot["id"], "script": "不应被采用"}))
        return answer

    with patch("app.creation.generate_output", side_effect=also_changes_first):
        scoped = check(owner.post(flow + "/generate", json=single_shot))
    scoped_board = scoped["records"][-1]
    assert scoped_board["result"]["shots"][0] == first_shot
    assert scoped_board["result"]["shots"][1]["video_prompt"] == single_shot["instruction"]
    edited_shots = [{**item, "script": "这是编辑器里写的开场。"} if item["id"] == first_shot["id"] else item
                    for item in scoped_board["result"]["shots"]]
    edited = {"expected_revision": 10, "request_key": str(uuid4()), "shots": edited_shots}
    confirm_edited = flow + f"/artifacts/{scoped_board['id']}/confirm"
    check(owner.post(flow + f"/artifacts/{manual['id']}/confirm", json=edited), 409)
    check(reader.post(confirm_edited, json=edited), 403)
    applied = check(owner.post(confirm_edited, json=edited))
    assert applied["confirmed_storyboard_id"] == edited["request_key"]
    assert applied["storyboard"]["shots"] == edited_shots and not applied["storyboard_needs_confirmation"]
    assert next(item for item in applied["records"] if item["id"] == scoped_board["id"])["result"] == scoped_board["result"]
    assert check(owner.post(confirm_edited, json=edited))["revision"] == 11
    check(owner.post(confirm_edited, json={**edited, "shots": edited_shots[1:]}), 409)
    assert applied["storyboard"]["shots"][1]["video_prompt"] == single_shot["instruction"]
    availability = path + "/media-availability"
    assert all(not item["available"] for item in check(owner.get(availability)).values())
    assert all(not item["available"] for item in check(reader.get(availability)).values())
    with patch("app.videos.route_models", return_value=[(SimpleNamespace(model_id=MODEL), SimpleNamespace(kind="fal_video"))]):
        modes = check(owner.get(availability))
        assert modes["text_video"]["available"] and modes["text_video"]["remaining"] == 3
        assert not modes["image_video"]["available"]
    check(owner.put(flow + "/details", json={
        "expected_revision": 11, "title": "拍摄约束", "brief": {"constraints": "不提价格和折扣"},
    }))

    def with_context(provider, model, kind, context):
        assert context["brief"]["constraints"] == "不提价格和折扣"
        assert {"kind": "storyboard", "instruction": single_shot["instruction"]} in context["recent_creation"]
        return create_mock(kind, context)

    with patch("app.creation.generate_output", side_effect=with_context):
        new_script = check(owner.post(flow + "/generate", json=generate("script", 12, instruction="开场轻松一点")))
    assert new_script["brief"]["constraints"] == "不提价格和折扣"
    assert new_script["records"][-1]["result"]["segments"][0]["visual"]
    current_script = new_script["records"][-1]["id"]
    waiting_for_board = check(owner.post(flow + f"/artifacts/{current_script}/confirm", json={"expected_revision": 13}))
    assert waiting_for_board["storyboard_needs_confirmation"]
    history = check(owner.get(history_path))
    assert next(item["progress"] for item in history if item["id"] == draft["id"])["storyboard_needs_confirmation"]
    assert check(owner.get(path))["storyboard_needs_confirmation"]
    assert waiting_for_board["storyboard"]["number"] == 11
    assert all(not item["available"] for item in check(owner.get(availability)).values())
    for endpoint in ("images", "videos"):
        check(owner.post(path + "/" + endpoint, json={"shot_id": first_shot["id"], "expected_revision": 14,
                    "request_key": str(uuid4()), "confirmed": True}), 409)
    print("Creation permissions, quota, idempotence, revision conflicts, both branches and legacy storyboard passed.")
    print("Concurrent recovery, single quota charge, genuine failure retry and expired result passed.")
    print("Shot prompt editing, target isolation, confirmation and creative constraints passed.")
    print("Edited confirmation, retry, per-mode availability and previous-script guards passed.")


if __name__ == "__main__":
    main()
