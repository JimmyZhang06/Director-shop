"""Run against a dedicated database and Redis with the creation migration applied."""

from unittest.mock import patch
from uuid import uuid4

from sqlalchemy.orm import Session

from app.creation import create_mock
from app.db import engine
from app.models import AIAccessPolicy, AIModel, AIRoute, Membership, Provider, Workspace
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
        workspace_id = workspace.id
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
    check(owner.post(named_flow + "/generate", json=generate("script", 1)), 422)
    first_idea = "给本周新到的绣球拍个短片"
    generated_named = check(owner.post(named_flow + "/generate", json=generate("script", 1, instruction=first_idea)))
    assert generated_named["idea"] == first_idea and generated_named["storyboard"] is None
    assert first_idea in generated_named["records"][0]["result"]["segments"][0]["voiceover"]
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
    print("Creation permissions, quota, idempotence, revision conflicts, both branches and legacy storyboard passed.")


if __name__ == "__main__":
    main()
