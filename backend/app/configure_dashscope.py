"""Provision Model Studio generation routes before the operator supplies a key."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import engine
from .media_models import DASHSCOPE_IMAGE, DASHSCOPE_IMAGE_VIDEO, DASHSCOPE_KIND, DASHSCOPE_ORIGIN, DASHSCOPE_TEXT_VIDEO
from .models import AIModel, AIRoute, Provider

PROVIDER_NAME = "阿里云百炼（北京）"
MODELS = {
    DASHSCOPE_TEXT_VIDEO: ("video.generate", "万相 2.6 文生视频"),
    DASHSCOPE_IMAGE_VIDEO: ("video.generate", "万相 2.6 Flash 图生视频"),
    DASHSCOPE_IMAGE: ("image.generate", "万相 2.7 关键帧与参考图生成"),
}
ROUTES = {"video.generate": (DASHSCOPE_TEXT_VIDEO, DASHSCOPE_IMAGE_VIDEO), "image.generate": (DASHSCOPE_IMAGE, None)}


def configure(db):
    provider = db.execute(select(Provider).where(Provider.name == PROVIDER_NAME).with_for_update()).scalar_one_or_none()
    if provider is None:
        provider = Provider(name=PROVIDER_NAME, kind=DASHSCOPE_KIND, base_url=DASHSCOPE_ORIGIN,
                            timeout_seconds=25, enabled=True)
        db.add(provider)
        db.flush()
    if provider.kind != DASHSCOPE_KIND or provider.base_url != DASHSCOPE_ORIGIN:
        raise ValueError("已有同名服务商使用了其他适配器或地址")

    model_ids = {}
    for model_id, (capability, label) in MODELS.items():
        model = db.execute(select(AIModel).where(AIModel.provider_id == provider.id, AIModel.model_id == model_id,
                                                 AIModel.capability == capability)).scalar_one_or_none()
        if model is None:
            model = AIModel(provider_id=provider.id, model_id=model_id, capability=capability, label=label,
                            parameters={}, enabled=True)
            db.add(model)
            db.flush()
        model_ids[model_id] = model.id

    for capability, (primary, secondary) in ROUTES.items():
        route = db.get(AIRoute, capability, with_for_update=True)
        desired = (model_ids[primary], model_ids.get(secondary))
        if route and (route.primary_model_id, route.fallback_model_id) != desired:
            raise ValueError(f"{capability} 已有不同的路由")
        if not route:
            db.add(AIRoute(capability=capability, primary_model_id=desired[0], fallback_model_id=desired[1]))
    return bool(provider.encrypted_key)


def main():
    try:
        with Session(engine) as db, db.begin():
            has_key = configure(db)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    print("阿里云百炼视频与图片路由已配置。" + ("密钥已存在。" if has_key else "等待填写 API Key。"))


if __name__ == "__main__":
    main()
