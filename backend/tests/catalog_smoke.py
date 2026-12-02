"""Exercise catalog isolation and private object storage in a dedicated database."""

from datetime import timedelta
from io import BytesIO
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import Session

from app.config import FRONTEND_ORIGIN
from app.db import engine
from app.main import app
from app.models import Asset, LoginSession, Membership, User, Workspace, now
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
        own = f"/api/v1/workspaces/{first.id}"
        theirs = f"/api/v1/workspaces/{second.id}"

    profile = {"shop_name": "拾光咖啡", "brand_voice": ["自然"], "prohibited_claims": ["治愈失眠"]}
    assert writer.get(own + "/shop-profile").json() is None
    assert writer.put(own + "/shop-profile", json=profile).status_code == 200
    assert reader.put(own + "/shop-profile", json=profile).status_code == 403
    assert reader.get(own + "/shop-profile").json()["shop_name"] == "拾光咖啡"
    assert other.get(own + "/shop-profile").status_code == 404

    asset_url = own + "/assets?kind=product_image&name=coffee.png"
    assert writer.post(asset_url, content=b"<html>").status_code == 422
    assert reader.post(asset_url, content=b"data").status_code == 403
    image = BytesIO()
    Image.new("RGB", (2, 2)).save(image, format="PNG")
    binary = image.getvalue()
    uploaded = writer.post(asset_url, content=binary)
    assert uploaded.status_code == 201, uploaded.text
    asset = uploaded.json()
    try:
        content_url = f"/assets/{asset['id']}/content"
        response = reader.get(own + content_url)
        assert response.content == binary and response.headers["content-type"] == "image/png"
        assert other.get(theirs + content_url).status_code == 404
        assert other.get(own + "/assets").status_code == 404
        product = {"name": "手冲咖啡", "selling_points": ["花香"], "asset_ids": [asset["id"]], "status": "active"}
        assert other.post(theirs + "/products", json=product).status_code == 404
        assert reader.post(own + "/products", json=product).status_code == 403
        created = writer.post(own + "/products", json=product)
        assert created.status_code == 201, created.text
        saved = created.json()
        assert saved["asset_ids"] == [asset["id"]] and saved["price"] is None
        item = "/products/" + saved["id"]
        assert other.get(theirs + item).status_code == 404
        assert other.put(theirs + item, json={**product, "asset_ids": []}).status_code == 404
        response = writer.put(own + item, json={**product, "status": "archived", "asset_ids": []})
        assert response.status_code == 200 and response.json()["asset_ids"] == []
    finally:
        with Session(engine) as db:
            remove(db.get(Asset, UUID(asset["id"])).storage_key)
    print("Shop profile, products, object storage, media checks and workspace isolation passed.")


if __name__ == "__main__":
    main()
