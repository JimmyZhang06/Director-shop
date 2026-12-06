"""Run on an isolated database and Redis using the Mock model."""

from unittest.mock import patch
from uuid import uuid4

from sqlalchemy.orm import Session

from app.agent.conversation import Decision
from app.creation import avoid_repeated_voiceover
from app.creation_worker import process_next
from app.db import engine
from app.models import AIAccessPolicy, AIModel, AIRoute, ChatUsage, Membership, Provider, Workspace, now
from tests.planner_smoke import account


def main():
    with Session(engine) as db, db.begin():
        user, client = account(db)
        workspace = Workspace(name="Director workflow smoke")
        provider = Provider(name=f"workflow mock {uuid4().hex}", kind="mock", enabled=True, timeout_seconds=2)
        db.add_all([workspace, provider])
        db.flush()
        workspace_id, user_id = workspace.id, user.id
        db.add(Membership(workspace_id=workspace_id, user_id=user_id, role="workspace_owner"))
        model = AIModel(provider_id=provider.id, label="Workflow mock", model_id="workflow-mock",
                        capability="llm.chat", parameters={}, enabled=True)
        db.add(model)
        db.flush()
        db.merge(AIRoute(capability="llm.chat", primary_model_id=model.id))
        db.merge(AIAccessPolicy(capability="llm.chat", role="workspace_owner", daily_limit=20))

    def check(response, expected=200):
        assert response.status_code == expected, response.text
        return response.json()

    shot = {"id": "s1", "role": "开场", "duration": 4, "shotSize": "特写", "cameraMotion": "温柔定格",
            "transition": "切", "lighting": "自然光", "script": "拿铁现做。", "prompt": "杯子",
            "image": "cafe", "altImage": "cafe"}
    shots = [shot, {**shot, "id": "s2"}, {**shot, "id": "s3", "script": "欢迎来试喝。"}]
    base = f"/api/v1/workspaces/{workspace_id}/projects"
    project = check(client.post(base, json={"title": "Apple 测试", "preset": "cafe", "shots": shots}), 201)
    flow = f"/api/v1/projects/{project['id']}/creation"
    progress = next(item["progress"] for item in check(client.get(base + "?history=true")) if item["id"] == project["id"])
    assert progress["shots"] == 3 and progress["duration"] == 12 and not progress["production_started"]

    message = {"kind": "storyboard", "mode": "director", "channel": "voice", "defer": True,
               "expected_revision": 1, "request_key": str(uuid4()), "instruction": "你觉得画面的设计应该是什么样的？"}
    initial = check(client.post(flow + "/generate", json=message))
    assert initial["records"][-1]["status"] == "generating"
    assert check(client.post(flow + "/generate", json=message))["records"][-1]["id"] == message["request_key"]
    assert process_next()
    view = check(client.get(flow + "?director=true"))
    reply = view["records"][-1]
    assert reply["kind"] == "conversation" and reply["channel"] == "voice" and reply["result"]["spoken"]
    assert view["revision"] == 1 and view["storyboard"]["shots"] == shots
    assert check(client.post(flow + "/generate", json=message))["records"] == view["records"]
    assert not check(client.get(flow))["records"]
    with Session(engine) as db:
        assert db.get(ChatUsage, (workspace_id, user_id, now().date())).requests == 1

    request = {**message, "request_key": str(uuid4()), "channel": "text", "instruction": "只改第三镜，留些现场声",
               "shot_id": "s1"}
    check(client.post(flow + "/generate", json=request))
    assert process_next()
    view = check(client.get(flow + "?director=true"))
    draft = view["records"][-1]
    assert draft["result"]["shot_id"] == "s3" and draft["result"]["shots"][:2] == shots[:2]
    assert draft["result"]["shots"][2] != shots[2] and view["storyboard"]["shots"] == shots

    request = {**message, "request_key": str(uuid4()), "expected_revision": view["revision"],
               "instruction": "打开分镜"}
    check(client.post(flow + "/generate", json=request))
    with patch("app.creation.decide", return_value=Decision(action="open", kind="storyboard", message="分镜在这里。")):
        assert process_next()
    opened = check(client.get(flow + "?director=true"))["records"][-1]
    assert opened["result"]["artifact_id"] == draft["id"]
    history = check(client.get(flow + "/history?before=" + opened["id"]))
    assert [item["id"] for item in history["records"]] == [reply["id"], draft["id"]]

    workspace_path = f"/api/v1/workspaces/{workspace_id}/creation"

    def new_project(title):
        project = check(client.post(workspace_path, json={"title": title, "request_key": str(uuid4())}), 201)
        return f"/api/v1/projects/{project['id']}/creation", project["revision"]

    def say(path, revision, text, **fields):
        data = {"mode": "director", "kind": "script", "request_key": str(uuid4()),
                "instruction": text, "expected_revision": revision, **fields}
        view = check(client.post(path + "/generate?director=true", json=data))
        answer = next(item for item in view["records"] if item["id"] == data["request_key"])
        assert answer["status"] == "ready", answer
        return view, answer

    flow, revision = new_project("桂花拿铁写稿门槛")
    view, answer = say(flow, revision, "我们刚上了桂花拿铁，想让路过的人来店里试喝。")
    assert answer["kind"] == "conversation" and answer["result"]["offer_script"] and view["revision"] == revision
    view, answer = say(flow, revision, "方向可以")
    assert answer["kind"] == "conversation" and view["revision"] == revision
    view, answer = say(flow, revision, "请按刚才的方向写一版剧本，写好就打开。")
    assert answer["kind"] == "script" and answer["result"]["open_artifact"] and view["revision"] == revision + 1
    script_id = answer["id"]
    segments = answer["result"]["segments"]
    view, answer = say(flow, view["revision"], "把开场缩短一点", base_artifact_id=script_id, segment_index=0)
    suggestion = answer["result"]["script_suggestion"]
    assert suggestion["index"] == 0 and suggestion["artifact_id"] == script_id and view["revision"] == revision + 1
    edited = [suggestion["segment"], {**segments[1], "voiceover": "这句本轮不应被采用"}, segments[2]]
    view = check(client.put(flow + f"/artifacts/{script_id}?director=true", json={
        "expected_revision": view["revision"], "request_key": str(uuid4()), "segment_index": 0, "segments": edited,
    }))
    assert view["records"][-1]["result"]["segments"] == [suggestion["segment"], *segments[1:]]

    partial, revision = new_project("背景不足")
    view, answer = say(partial, revision, "帮我写一版剧本")
    assert answer["result"]["script_conversation"]["pending"]["waiting"] == "subject" and view["revision"] == revision
    view, answer = say(partial, revision, "主角是桂花拿铁")
    assert answer["result"]["script_conversation"]["pending"]["waiting"] == "goal" and view["revision"] == revision
    view, answer = say(partial, revision, "想让路过的人来店里试喝")
    assert answer["kind"] == "script" and view["revision"] == revision + 1

    paused, revision = new_project("先聊拍法")
    say(paused, revision, "帮我写一份剧本")
    view, answer = say(paused, revision, "先别写剧本了，我们先聊聊桂花拿铁。")
    assert not answer["result"]["script_conversation"].get("pending")
    view, answer = say(paused, revision, "让刷到的人来店里试喝")
    assert answer["kind"] == "conversation" and view["revision"] == revision

    voice, revision = new_project("语音写稿确认")
    view, answer = say(voice, revision, "我们刚上了桂花拿铁，想让路过的人来店里试喝。", channel="voice")
    assert answer["kind"] == "conversation" and answer["result"]["offer_script"]
    view, answer = say(voice, revision, "可以", channel="voice")
    assert answer["kind"] == "script" and view["revision"] == revision + 1

    avoid_repeated_voiceover(shots)
    assert [item["script"] for item in shots] == ["拿铁现做。", "", "欢迎来试喝。"]
    print("Director workflow passed: durable turns, single charge, advice, isolated shot draft, opening and history.")
    print("Script authorization, clarification, pause, exact segment preview and scoped save passed.")


if __name__ == "__main__":
    main()
