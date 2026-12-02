from fastapi import HTTPException
from sqlalchemy import select

from ..models import Asset, ConversationTurn, Product, ProductAsset, ProjectBrief, ReferenceAnalysis, ShopProfile
from ..project_store import latest_version


def active_products(db, workspace_id, product_ids):
    items = db.scalars(select(Product).where(Product.workspace_id == workspace_id,
                                             Product.id.in_(product_ids))).all()
    active = {item.id: item for item in items if item.details["status"] == "active"}
    if len(active) != len(product_ids):
        raise HTTPException(404, "部分所选商品不可用")
    return [active[item] for item in product_ids]


def build_context(db, project, product_ids, reference_ids=()):
    profile = db.get(ShopProfile, project.workspace_id)
    brief = db.get(ProjectBrief, project.id)
    products = []
    for item in active_products(db, project.workspace_id, product_ids):
        asset_ids = db.scalars(select(ProductAsset.asset_id).where(ProductAsset.product_id == item.id)).all()
        facts = {key: value for key, value in item.details.items() if value not in (None, "", [], {}) and key != "status"}
        products.append({**facts, "id": str(item.id), "asset_ids": [str(asset_id) for asset_id in asset_ids]})
    references = db.execute(select(Asset, ReferenceAnalysis).join(ReferenceAnalysis).where(
        Asset.workspace_id == project.workspace_id, Asset.id.in_(reference_ids),
        Asset.kind.in_(("reference_video", "generated_video")), ReferenceAnalysis.status == "succeeded",
    )).all()
    if len(references) != len(reference_ids):
        raise HTTPException(404, "部分所选参考片分析不可用")
    history = db.scalars(select(ConversationTurn).where(
        ConversationTurn.project_id == project.id, ConversationTurn.revision <= project.revision,
    ).order_by(ConversationTurn.revision.desc()).limit(4)).all()
    version = latest_version(db, project)
    return {
        "project": {"title": project.title, "brief": brief.details if brief else {}},
        "shop_profile": profile.details if profile else {},
        "products": products,
        "style_references": [{"asset_id": str(asset.id), "name": asset.name, "analysis": report.details}
                             for asset, report in references],
        "shots": version.shots if version else [],
        "recent_conversation": [{"user": item.prompt, "director": item.reply} for item in reversed(history)],
    }
