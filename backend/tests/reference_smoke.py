"""Exercise actual reference video decoding and Mock vision in a dedicated database."""

from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from imageio_ffmpeg import get_ffmpeg_exe
from sqlalchemy.orm import Session

from app.config import FRONTEND_ORIGIN
from app.db import engine
from app.main import app
from app.models import AIModel, AIRoute, AIAccessPolicy, Asset, Provider, LoginSession, Membership, User, Workspace, now
from app.object_storage import remove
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
        owner, writer = account(db)
        viewer, reader = account(db)
        outsider, other = account(db)
        first = Workspace(name="Shop one")
        second = Workspace(name="Shop two")
        db.add_all([first, second])
        db.flush()
        db.add_all([
            Membership(workspace_id=first.id, user_id=owner.id, role="workspace_owner"),
            Membership(workspace_id=first.id, user_id=viewer.id, role="viewer"),
            Membership(workspace_id=second.id, user_id=outsider.id, role="workspace_owner"),
        ])
        provider = Provider(name=f"vision fixture {uuid4().hex}", kind="mock", enabled=True, timeout_seconds=2)
        db.add(provider)
        db.flush()
        model = AIModel(provider_id=provider.id, label="Mock vision", model_id="mock-vision", capability="vision.analyze",
                        parameters={}, enabled=True)
        db.add(model)
        db.flush()
        db.merge(AIRoute(capability="vision.analyze", primary_model_id=model.id))
        db.merge(AIAccessPolicy(capability="vision.analyze", role="workspace_owner", daily_limit=1))
        own = f"/api/v1/workspaces/{first.id}"
        theirs = f"/api/v1/workspaces/{second.id}"


    with TemporaryDirectory() as folder:
        file = Path(folder) / "fixture.mp4"
        subprocess.run([get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-f", "lavfi",
                        "-i", "color=c=blue:size=64x64:rate=8:duration=2", "-threads", "1",
                        "-pix_fmt", "yuv420p", str(file)], timeout=20, check=True)
        binary = file.read_bytes()
    upload = own + "/assets?kind=reference_video&name=Blue%20scene.mp4"
    ids = []
    try:
        for _ in range(2):
            response = writer.post(upload, content=binary)
            assert response.status_code == 201, response.text
            ids.append(response.json()["id"])
        url = f"/references/{ids[0]}/analysis"
        assert reader.post(own + url).status_code == 403
        assert other.post(theirs + url).status_code == 404
        response = writer.post(own + url)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["analysis_status"] == "succeeded", result
        assert result["analysis"]["tags"] == ["Mock"]
        assert writer.post(own + url).json() == result
        assert writer.post(own + f"/references/{ids[1]}/analysis").status_code == 429
        assert len(reader.get(own + "/references?query=mock").json()) == 1
        assert other.get(own + "/references").status_code == 404
        content = reader.get(own + f"/assets/{ids[0]}/content", headers={"Range": "bytes=0-15"})
        assert content.status_code == 206 and content.content == binary[:16]
    finally:
        with Session(engine) as db:
            for asset_id in ids:
                remove(db.get(Asset, UUID(asset_id)).storage_key)
    print("Reference decoding, Mock analysis, search, byte-range playback and quotas passed.")


if __name__ == "__main__":
    main()
