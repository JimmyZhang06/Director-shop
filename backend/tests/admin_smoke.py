"""Run against the local development stack, including Mailpit."""
import json
import subprocess
import unittest
from uuid import uuid4

import auth_smoke as auth


class AdminSmoke(auth.AuthSmoke):
    def change_role(self, email, role):
        subprocess.run(
            ["docker", "compose", "-p", "director-platform", "exec", "-T", "api",
             "python", "-m", "app.manage", email, role],
            check=True, capture_output=True,
        )

    def test_control_plane(self):
        admin, operator, anonymous = auth.client(), auth.client(), auth.client()
        email = self.signup(admin)
        self.call(anonymous, "GET", "/admin/providers", 401)
        self.call(admin, "GET", "/admin/providers", 403)
        self.change_role(email, "platform_super_admin")
        operator_email = self.signup(operator)
        self.change_role(operator_email, "platform_operator")
        self.call(operator, "GET", "/admin/providers", 200)
        options = self.call(operator, "GET", "/admin/provider-options", 200)
        self.assertIn("https://api.openai.com", options["approved_origins"])
        self.assertEqual(options["adapter_capabilities"]["fal_video"], ["image.generate", "video.generate"])
        suffix = uuid4().hex[:8]
        mock = {"name": f"Mock {suffix}", "kind": "mock"}
        self.call(operator, "POST", "/admin/providers", 403, mock)
        provider = self.call(admin, "POST", "/admin/providers", 201, mock)
        provider_path = "/admin/providers/" + provider["id"]
        self.assertEqual(self.call(admin, "POST", provider_path + "/test", 200),
                         {"ok": True, "mock": True})

        secret = "test-key-" + uuid4().hex
        real = {"name": f"Compatible {suffix}", "kind": "openai_compatible",
                "base_url": "https://api.openai.com/v1", "api_key": secret}
        invalid = {**real, "base_url": "https://127.0.0.1/v1"}
        self.call(admin, "POST", "/admin/providers", 422, invalid)
        stored = self.call(admin, "POST", "/admin/providers", 201, real)
        self.assertTrue(stored["key_mask"])
        ciphertext = subprocess.check_output(
            ["docker", "compose", "-p", "director-platform", "exec", "-T", "postgres",
             "psql", "-U", "director", "-d", "director", "-Atc",
             f"SELECT encrypted_key FROM ai_providers WHERE id = '{stored['id']}'"],
            text=True,
        ).strip()
        self.assertTrue(ciphertext.startswith("gAAAA"))
        for response in (stored, self.call(operator, "GET", "/admin/providers", 200)):
            self.assertNotIn(secret, json.dumps(response))
            self.assertNotIn(ciphertext, json.dumps(response))

        model = {"provider_id": provider["id"], "label": f"Mock {suffix}",
                 "model_id": "mock-chat", "capability": "llm.chat"}
        primary = self.call(admin, "POST", "/admin/models", 201, model)
        self.call(admin, "POST", "/admin/models", 422, {**model, "capability": "speech.tts"})
        self.call(admin, "POST", "/admin/models", 422, {**model, "parameters": {"max_tokens": 50}})
        fallback = self.call(admin, "POST", "/admin/models", 201, {**model, "model_id": "mock-fallback"})
        route = {"primary_model_id": primary["id"], "fallback_model_id": fallback["id"]}
        self.call(admin, "PUT", "/admin/routes/speech.tts", 422, route)
        self.call(admin, "PUT", "/admin/routes/llm.chat", 200, route)
        self.call(admin, "PUT", "/admin/models/" + primary["id"], 200, {**model, "enabled": False})
        self.call(admin, "PUT", "/admin/routes/llm.chat", 422, route)
        available = self.call(admin, "GET", "/admin/routes/llm.chat/available", 200)
        self.assertEqual(available, [{"model_id": fallback["id"], "mock": True}])
        self.call(admin, "PUT", "/admin/policies/llm.chat/creator", 200, {"daily_limit": 30})
        self.call(admin, "PUT", provider_path, 200, {**mock, "enabled": False})
        self.call(admin, "GET", "/admin/routes/llm.chat/available", 503)
        self.call(admin, "POST", provider_path + "/test", 409)
        self.call(operator, "GET", "/admin/email", 403)
        self.assertEqual(self.call(admin, "POST", "/admin/email/test", 200), {"ok": True})
        audit = self.call(operator, "GET", "/admin/audit", 200)
        self.assertIn("email.test.ok", {item["action"] for item in audit})
        self.assertTrue(any(item["action"] == "provider.create" and item["target"] == stored["id"]
                            for item in audit))
        self.assertNotIn(secret, json.dumps(audit))
        self.change_role(email, "none")
        self.call(admin, "GET", "/admin/providers", 403)



    def test_projects(self):
        owner, outsider = auth.client(), auth.client()
        owner_email = self.signup(owner)
        outsider_email = self.signup(outsider)
        self.change_role(owner_email, "platform_super_admin")
        mock = self.call(owner, "POST", "/admin/providers", 201, {
            "name": "Project test " + uuid4().hex[:8], "kind": "mock",
        })
        model = self.call(owner, "POST", "/admin/models", 201, {
            "provider_id": mock["id"], "label": "Project test", "model_id": "mock-director",
            "capability": "llm.chat",
        })
        self.call(owner, "PUT", "/admin/routes/llm.chat", 200, {"primary_model_id": model["id"]})
        self.call(owner, "PUT", "/admin/policies/llm.chat/workspace_owner", 200, {"daily_limit": 1})

        workspace = self.call(owner, "GET", "/workspaces", 200)[0]["id"]
        workspace_path = "/workspaces/" + workspace
        list_path = workspace_path + "/projects"
        shot = {
            "id": "s1", "role": "开场", "duration": 3, "shotSize": "近景特写", "cameraMotion": "温柔定格",
            "transition": "软切", "lighting": "自然光", "script": "原始台词", "prompt": "",
            "image": "cafe", "altImage": "limestone",
        }
        draft = {"title": "云端验收项目", "preset": "cafe", "shots": [shot]}
        self.call(owner, "POST", list_path, 422, {**draft, "shots": [shot, shot]})
        project = self.call(owner, "POST", list_path, 201, draft)
        path = "/projects/" + project["id"]
        self.call(outsider, "GET", list_path, 404)
        self.call(outsider, "GET", path, 404)
        self.assertEqual(self.call(owner, "GET", list_path, 200)[0]["id"], project["id"])
        self.call(owner, "PUT", workspace_path + "/members", 200, {"email": outsider_email, "role": "viewer"})
        self.call(outsider, "GET", path, 200)
        self.call(outsider, "PUT", path + "/storyboard", 403, {"expected_revision": 1, "shots": [shot]})

        saved = self.call(owner, "PUT", path + "/storyboard", 200, {
            "expected_revision": 1, "shots": [{**shot, "script": "手动修改后的台词"}],
        })
        self.assertEqual(saved["revision"], 2)
        self.assertEqual(saved["versions"][0]["shots"][0]["script"], "原始台词")
        self.call(owner, "PUT", path + "/storyboard", 409, {"expected_revision": 1, "shots": [shot]})
        chat = {"text": "把第 1 镜改为 5 秒", "expected_revision": 2, "request_key": str(uuid4())}
        self.call(outsider, "POST", path + "/chat", 403, chat)
        changed = self.call(owner, "POST", path + "/chat", 200, chat)
        self.assertEqual(changed["revision"], 3)
        self.assertEqual(changed["versions"][-1]["shots"][0]["duration"], 5)
        self.assertEqual(changed["versions"][1]["shots"][0]["duration"], 3)
        self.assertTrue(changed["turns"][0]["mock"])
        self.assertEqual(self.call(owner, "POST", path + "/chat", 200, chat), changed)
        self.call(owner, "POST", path + "/chat", 429, {
            **chat, "request_key": str(uuid4()), "expected_revision": 3,
        })
        self.assertEqual(self.call(owner, "GET", path, 200), changed)
        self.change_role(owner_email, "none")


if __name__ == "__main__":
    unittest.main()
