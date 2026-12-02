"""Exercise the planner with a dedicated PostgreSQL database and Mock model."""

from datetime import timedelta
from unittest.mock import patch
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.agent.planner import propose
from app.config import FRONTEND_ORIGIN
from app.db import engine
from app.main import app
from app.models import AgentToolCall, Asset, AIAccessPolicy, AIModel, AIRoute, LoginSession, Membership, Provider, User, Workspace, now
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
        workspace_id, actor_id = workspace.id, user.id

    shot = {"id": "s1", "role": "开场", "duration": 4, "shotSize": "近景", "cameraMotion": "慢慢推进",
            "transition": "切", "lighting": "自然光", "script": "", "prompt": "",
            "image": "cafe", "altImage": "cafe"}
    created = owner.post(f"/api/v1/workspaces/{workspace_id}/projects",
                         json={"preset": "cafe", "title": "Legacy format", "shots": [shot, {**shot, "id": "s2"}]})
    assert created.status_code == 201, created.text
    path = f"/api/v1/projects/{created.json()['id']}"



    catalog = f"/api/v1/workspaces/{workspace_id}"
    product = owner.post(catalog + "/products", json={"name": "测试拿铁", "status": "active"})
    assert product.status_code == 201, product.text
    product_id = product.json()["id"]
    assert reader.put(path + "/brief", json={"expected_revision": 1}).status_code == 403
    assert owner.put(path + "/brief", json={"expected_revision": 1, "goal": "新品种草"}).json()["revision"] == 2
    runs = path + "/agent/runs"
    args = {"expected_revision": 2, "text": "为商品规划分镜", "request_key": str(uuid4()), "product_ids": [product_id]}
    assert outsider.post(runs, json=args).status_code == 404
    assert reader.post(runs, json=args).status_code == 403
    assert owner.post(runs, json={**args, "product_ids": [str(uuid4())]}).status_code == 404
    def inspect(provider, model, context, text):
        assert context["project"]["brief"]["goal"] == "新品种草"
        assert context["products"][0]["name"] == "测试拿铁"
        assert "price" not in context["products"][0]
        return propose(provider, model, context, text)

    with patch("app.agent.runs.propose", side_effect=inspect):
        response = owner.post(runs, json=args)
    assert response.status_code == 201, response.text
    run = response.json()
    assert run["status"] == "awaiting_confirmation" and run["plan"]["source_product_ids"] == [product_id]
    assert owner.get(path).json()["revision"] == 2
    assert owner.post(runs, json=args).json()["id"] == run["id"]
    assert owner.post(runs, json={**args, "text": "不同指令"}).status_code == 409
    url = runs + "/" + run["id"]
    assert owner.post(url + "/confirm").json()["result_revision"] == 3
    assert owner.post(url + "/confirm").json()["result_revision"] == 3
    with Session(engine) as db:
        assert db.get(AgentToolCall, (UUID(run["id"]), 1)).status == "succeeded"
    assert "测试拿铁" in owner.get(path).json()["versions"][-1]["shots"][0]["prompt"]
    with Session(engine) as db, db.begin():
        db.add(Asset(workspace_id=workspace_id, project_id=UUID(created.json()["id"]), kind="generated_video",
                     name="历史拿铁视频", storage_key=str(uuid4()), mime_type="video/mp4", file_size=100,
                     created_by=actor_id))
    history = owner.get(catalog + "/references", params={"product_id": product_id})
    assert history.status_code == 200 and history.json()[0]["name"] == "历史拿铁视频"
    assert owner.get(catalog + "/references", params={"product_id": str(uuid4())}).status_code == 404


    question = owner.post(runs, json={**args, "expected_revision": 3, "text": "改好一点",
                                      "request_key": str(uuid4())}).json()
    assert question["status"] == "needs_clarification" and question["plan"]["questions"]
    assert owner.post(runs + "/" + question["id"] + "/confirm").status_code == 409
    stale = owner.post(runs, json={**args, "expected_revision": 3, "request_key": str(uuid4())}).json()
    assert owner.put(path + "/brief", json={"expected_revision": 3, "goal": "新目标"}).status_code == 200
    assert owner.post(runs + "/" + stale["id"] + "/confirm").status_code == 409
    assert owner.post(runs + "/" + stale["id"] + "/cancel").json()["status"] == "cancelled"
    print("Planner context, private catalog, preview, confirmation, version guard and run trace passed.")


if __name__ == "__main__":
    main()
