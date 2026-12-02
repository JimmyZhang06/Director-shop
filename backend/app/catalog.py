from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from .models import Asset, Product, ProductAsset, ShopProfile, now
from .project_store import CREATORS
from .security import CurrentUser, Db
from .workspaces import membership

router = APIRouter(prefix="/workspaces/{workspace_id}", tags=["catalog"])
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)]
Notes = Annotated[list[Short], Field(max_length=12)]
Long = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shop_name: Name
    category: Short = ""
    introduction: Long = ""
    brand_voice: Notes = Field(default_factory=list)
    visual_style: Notes = Field(default_factory=list)
    target_audience: Notes = Field(default_factory=list)
    prohibited_claims: Notes = Field(default_factory=list)
    platform_preferences: Notes = Field(default_factory=list)


class ProductInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    category: Short = ""
    description: Long = ""
    selling_points: Notes = Field(default_factory=list)
    specifications: dict[Name, Short] = Field(default_factory=dict, max_length=16)
    price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    promotion: Short | None = None
    prohibited_claims: Notes = Field(default_factory=list)
    status: Literal["draft", "active", "archived"] = "draft"
    asset_ids: list[UUID] = Field(default_factory=list, max_length=12)


def require_catalog_write(db, workspace_id, user_id, roles=CREATORS):
    role = membership(db, workspace_id, user_id).role
    if role not in roles:
        raise HTTPException(403, "没有编辑工作空间资料的权限")


def product_view(db, item):
    asset_ids = db.scalars(select(ProductAsset.asset_id).where(
        ProductAsset.product_id == item.id).order_by(ProductAsset.asset_id)).all()
    return {**item.details, "id": item.id, "asset_ids": asset_ids, "updated_at": item.updated_at}


def product_for_workspace(db, workspace_id, product_id, lock=False):
    query = select(Product).where(Product.id == product_id, Product.workspace_id == workspace_id)
    item = db.scalar(query.with_for_update() if lock else query)
    if item is None:
        raise HTTPException(404, "商品不存在")
    return item


@router.get("/shop-profile")
def get_profile(workspace_id: UUID, user: CurrentUser, db: Db):
    membership(db, workspace_id, user.id)
    item = db.get(ShopProfile, workspace_id)
    return {**item.details, "updated_at": item.updated_at} if item else None


@router.put("/shop-profile")
def save_profile(workspace_id: UUID, data: ProfileInput, user: CurrentUser, db: Db):
    require_catalog_write(db, workspace_id, user.id, {"workspace_owner", "workspace_admin"})
    values = {"details": data.model_dump(), "updated_at": now()}
    db.execute(insert(ShopProfile).values(workspace_id=workspace_id, **values)
               .on_conflict_do_update(index_elements=[ShopProfile.workspace_id], set_=values))
    db.commit()
    return {**values["details"], "updated_at": values["updated_at"]}


@router.get("/products")
def list_products(workspace_id: UUID, user: CurrentUser, db: Db, offset: int = 0):
    membership(db, workspace_id, user.id)
    if offset < 0:
        raise HTTPException(422, "分页偏移无效")
    items = db.scalars(select(Product).where(Product.workspace_id == workspace_id)
                       .order_by(Product.updated_at.desc(), Product.id).offset(offset).limit(50))
    return [product_view(db, item) for item in items]


@router.get("/products/{product_id}")
def get_product(workspace_id: UUID, product_id: UUID, user: CurrentUser, db: Db):
    membership(db, workspace_id, user.id)
    return product_view(db, product_for_workspace(db, workspace_id, product_id))


def persist_product(db, item, data, *, create=False):
    ids = set(data.asset_ids)
    available = set(db.scalars(select(Asset.id).where(
        Asset.workspace_id == item.workspace_id, Asset.kind == "product_image",
        Asset.project_id.is_(None), Asset.id.in_(ids),
    )))
    if ids != available:
        raise HTTPException(404, "商品图片不存在")
    item.details = data.model_dump(mode="json", exclude={"asset_ids"})
    item.updated_at = now()
    if create:
        db.add(item)
        db.flush()
    else:
        db.execute(delete(ProductAsset).where(ProductAsset.product_id == item.id))
    db.add_all([ProductAsset(product_id=item.id, asset_id=asset_id) for asset_id in ids])
    db.flush()
    result = product_view(db, item)
    db.commit()
    return result


@router.post("/products", status_code=201)
def create_product(workspace_id: UUID, data: ProductInput, user: CurrentUser, db: Db):
    require_catalog_write(db, workspace_id, user.id)
    return persist_product(db, Product(id=uuid4(), workspace_id=workspace_id), data, create=True)


@router.put("/products/{product_id}")
def save_product(workspace_id: UUID, product_id: UUID, data: ProductInput, user: CurrentUser, db: Db):
    require_catalog_write(db, workspace_id, user.id)
    return persist_product(db, product_for_workspace(db, workspace_id, product_id, lock=True), data)
