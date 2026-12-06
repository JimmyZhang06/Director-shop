from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field, SecretStr, StringConstraints
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError

from . import mail, outlook_mail, providers
from .media_models import DASHSCOPE_KIND, DASHSCOPE_ORIGIN, FAL_QUEUE, model_options
from .models import AIAccessPolicy, AIModel, AIInvocation, AIRoute, AuditLog, EmailSettings, OutlookMailSettings, Provider, User, VideoJob
from .security import COOKIE, CurrentUser, Db, limit
from .videos import today

router = APIRouter(prefix="/admin", tags=["admin"])
Capability = Literal["llm.chat", "speech.stt", "speech.tts", "image.generate", "video.generate", "vision.analyze"]
Role = Literal["workspace_owner", "workspace_admin", "creator", "editor", "viewer"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Kind = Literal["mock", "openai_compatible", "fal_video", "dashscope_media"]
FAL_MODELS = model_options("fal_video")
DASHSCOPE_MODELS = model_options(DASHSCOPE_KIND)
ADAPTER_CAPABILITIES = {
    "mock": {"llm.chat", "speech.stt", "vision.analyze"},
    "openai_compatible": {"llm.chat", "speech.stt", "speech.tts", "vision.analyze"},
    "fal_video": set(FAL_MODELS),
    DASHSCOPE_KIND: set(DASHSCOPE_MODELS),
}


def admin_reader(user: CurrentUser):
    if user.platform_role not in {"platform_super_admin", "platform_operator"}:
        raise HTTPException(403, "没有管理后台权限")
    return user


def admin_writer(user: CurrentUser):
    if user.platform_role != "platform_super_admin":
        raise HTTPException(403, "需要平台管理员权限")
    return user


Reader = Annotated[User, Depends(admin_reader)]
Writer = Annotated[User, Depends(admin_writer)]


class ProviderInput(BaseModel):
    name: Name
    kind: Kind
    base_url: str | None = Field(default=None, max_length=512)
    api_key: SecretStr | None = Field(default=None, min_length=1, max_length=4096)
    timeout_seconds: int = Field(default=15, ge=1, le=30)
    enabled: bool = True


class ModelInput(BaseModel):
    provider_id: UUID
    label: Name
    model_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    capability: Capability
    parameters: dict[str, str | int | float | bool | None] = Field(default_factory=dict, max_length=30)
    enabled: bool = True


class RouteInput(BaseModel):
    primary_model_id: UUID
    fallback_model_id: UUID | None = None


class PolicyInput(BaseModel):
    daily_limit: int = Field(ge=0, le=100000)


class EmailSettingsInput(BaseModel):
    host: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=253)]
    port: int
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=320)]
    sender: EmailStr
    password: SecretStr | None = Field(default=None, min_length=1, max_length=4096)


class OutlookStartInput(BaseModel):
    client_id: UUID
    client_secret: SecretStr = Field(min_length=1, max_length=4096)
    sender: EmailStr


class OutlookConnectInput(BaseModel):
    state: str = Field(min_length=32, max_length=128)
    code: SecretStr = Field(min_length=1, max_length=8192)


def provider_view(provider):
    return {
        "id": provider.id, "name": provider.name, "kind": provider.kind,
        "base_url": provider.base_url, "timeout_seconds": provider.timeout_seconds,
        "enabled": provider.enabled, "available": providers.available(provider),
        "key_mask": "••••••••" if provider.encrypted_key else None,
        "native_speech_models": providers.native_speech_models(provider),
    }


def model_view(model):
    return {"id": model.id, **ModelInput.model_validate(model, from_attributes=True).model_dump()}


def save(db, request, user, action, target):
    db.add(AuditLog(actor_id=user.id, action=action, target=str(target), request_id=request.state.request_id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "配置与现有记录冲突") from None


@router.get("/me")
def admin_me(user: Reader):
    return {"role": user.platform_role}


@router.get("/provider-options")
def provider_options(user: Reader):
    return {"approved_origins": sorted(providers.approved_origins()),
            "adapter_capabilities": {kind: sorted(items) for kind, items in ADAPTER_CAPABILITIES.items()},
            "fal_queue": FAL_QUEUE,
            "fal_models": {capability: sorted(items) for capability, items in FAL_MODELS.items()},
            "dashscope_origin": DASHSCOPE_ORIGIN,
            "dashscope_models": {capability: sorted(items) for capability, items in DASHSCOPE_MODELS.items()}}


@router.get("/providers")
def list_providers(user: Reader, db: Db):
    return [provider_view(item) for item in db.scalars(select(Provider).order_by(Provider.name))]


def update_provider(data, provider):
    key = data.api_key.get_secret_value() if data.api_key else None
    if data.kind == "mock":
        if data.base_url or key:
            raise HTTPException(422, "模拟服务商无需连接地址和密钥")
        base_url = None
    else:
        if data.kind != DASHSCOPE_KIND and (not data.base_url or not (key or provider.encrypted_key)):
            raise HTTPException(422, "请提供服务商地址和 API Key")
        if data.kind == "fal_video":
            if data.base_url.rstrip("/") != FAL_QUEUE:
                raise HTTPException(422, "fal 视频服务使用固定队列地址")
            base_url = FAL_QUEUE
        elif data.kind == DASHSCOPE_KIND:
            if data.base_url and data.base_url.rstrip("/") != DASHSCOPE_ORIGIN:
                raise HTTPException(422, "阿里云百炼使用中国内地固定地址")
            base_url = DASHSCOPE_ORIGIN
        else:
            base_url = providers.permitted_url(data.base_url)
        if provider.base_url and provider.base_url != base_url and not key:
            raise HTTPException(422, "变更服务商地址时需重新输入 API Key")
        if key is not None:
            if not key.isascii() or not key.isprintable() or key != key.strip():
                raise HTTPException(422, "API Key 格式无效")
            provider.encrypted_key = providers.encrypt(key)
    provider.name = data.name
    provider.base_url = base_url
    provider.timeout_seconds = data.timeout_seconds
    provider.enabled = data.enabled


@router.post("/providers", status_code=201)
def create_provider(data: ProviderInput, request: Request, user: Writer, db: Db):
    provider = Provider(id=uuid4(), kind=data.kind)
    update_provider(data, provider)
    db.add(provider)
    save(db, request, user, "provider.create", provider.id)
    return provider_view(provider)


@router.put("/providers/{provider_id}")
def edit_provider(provider_id: UUID, data: ProviderInput, request: Request, user: Writer, db: Db):
    provider = db.get(Provider, provider_id, with_for_update=True)
    if not provider:
        raise HTTPException(404, "服务商不存在")
    if provider.kind != data.kind:
        raise HTTPException(422, "现有服务商的适配器类型固定")
    update_provider(data, provider)
    save(db, request, user, "provider.update", provider.id)
    return provider_view(provider)


@router.post("/providers/{provider_id}/test")
def test_provider(provider_id: UUID, request: Request, user: Writer, db: Db):
    limit("provider-test", str(user.id), 20, 60)
    provider = db.get(Provider, provider_id)
    if not provider:
        raise HTTPException(404, "服务商不存在")
    if not provider.enabled:
        raise HTTPException(409, "服务商已停用")
    if provider.kind == "fal_video":
        raise HTTPException(422, "fal 密钥通过实际生成任务验证，提交会产生费用")
    if provider.kind == DASHSCOPE_KIND:
        raise HTTPException(422, "百炼密钥通过生成任务验证，提交会产生费用")
    mock = provider.kind == "mock"
    reason = None if mock else providers.ADAPTERS[provider.kind].connection_error(provider)
    save(db, request, user, "provider.test.failed" if reason else "provider.test.ok", provider.id)
    return {"ok": False, "mock": mock, "reason": reason} if reason else {"ok": True, "mock": mock}


@router.get("/models")
def list_models(user: Reader, db: Db):
    return [model_view(item) for item in db.scalars(select(AIModel).order_by(AIModel.label))]


def validate_model(db, data):
    provider = db.get(Provider, data.provider_id)
    if not provider:
        raise HTTPException(404, "服务商不存在")
    if data.capability not in ADAPTER_CAPABILITIES[provider.kind]:
        raise HTTPException(422, "该服务商适配器不支持所选模型能力")
    if provider.kind == "fal_video" and data.model_id not in FAL_MODELS[data.capability]:
        raise HTTPException(422, "请使用该能力支持的 fal 模型 ID")
    if provider.kind == DASHSCOPE_KIND and data.model_id not in DASHSCOPE_MODELS[data.capability]:
        raise HTTPException(422, "请使用该能力支持的阿里云百炼模型 ID")
    native_id = providers.native_speech_models(provider).get(data.capability)
    if native_id and data.model_id != native_id:
        raise HTTPException(422, f"该能力请使用 DeepSeek 语音配置 ID {native_id}")
    supported = {"llm.chat": {"temperature", "max_tokens"},
                 "vision.analyze": {"temperature", "max_tokens"}, "speech.tts": {"voice"},
                 "image.generate": {"estimated_usd_per_image"}, "video.generate": {"estimated_usd_per_second"}}
    for name in {"estimated_usd_per_image", "estimated_usd_per_second"} & data.parameters.keys():
        price = data.parameters[name]
        if type(price) not in (float, int) or not 0 <= price <= 1000:
            raise HTTPException(422, "预估单价须为 0–1000 美元")
    if data.capability == "speech.tts" and "voice" in data.parameters:
        voice = data.parameters["voice"]
        if not isinstance(voice, str) or not 0 < len(voice) <= 80:
            raise HTTPException(422, "音色必须是有效字符串")
        if native_id and voice not in providers.DEEPSEEK_VOICES:
            raise HTTPException(422, "DeepSeek 音色请选择 stella 或 tide")
    if set(data.parameters) - supported.get(data.capability, set()):
        raise HTTPException(422, "模型参数包含不支持的字段")
    if "temperature" in data.parameters:
        temperature = data.parameters["temperature"]
        if type(temperature) not in (float, int) or not 0 <= temperature <= 2:
            raise HTTPException(422, "temperature 须为 0–2 的数字")
    if "max_tokens" in data.parameters:
        max_tokens = data.parameters["max_tokens"]
        if type(max_tokens) is not int or not 128 <= max_tokens <= 4096:
            raise HTTPException(422, "max_tokens 须为 128–4096 的整数")


@router.post("/models", status_code=201)
def create_model(data: ModelInput, request: Request, user: Writer, db: Db):
    validate_model(db, data)
    model = AIModel(id=uuid4(), **data.model_dump())
    db.add(model)
    save(db, request, user, "model.create", model.id)
    return model_view(model)


@router.put("/models/{model_id}")
def edit_model(model_id: UUID, data: ModelInput, request: Request, user: Writer, db: Db):
    model = db.get(AIModel, model_id, with_for_update=True)
    if not model:
        raise HTTPException(404, "模型不存在")
    if model.capability != data.capability:
        raise HTTPException(422, "现有模型的能力类型固定")
    validate_model(db, data)
    for name, value in data.model_dump().items():
        setattr(model, name, value)
    save(db, request, user, "model.update", model.id)
    return model_view(model)


@router.get("/routes")
def list_routes(user: Reader, db: Db):
    return [{"capability": item.capability, **RouteInput.model_validate(item, from_attributes=True).model_dump()}
            for item in db.scalars(select(AIRoute).order_by(AIRoute.capability))]


@router.put("/routes/{capability}")
def set_route(capability: Capability, data: RouteInput, request: Request, user: Writer, db: Db):
    if data.primary_model_id == data.fallback_model_id:
        raise HTTPException(422, "主模型与备用模型必须不同")
    for model_id in (data.primary_model_id, data.fallback_model_id):
        if model_id is not None:
            model = db.get(AIModel, model_id)
            if not model or model.capability != capability:
                raise HTTPException(422, "模型与路由能力不匹配")
            provider = db.get(Provider, model.provider_id)
            pending_key = (provider and provider.enabled and provider.kind == DASHSCOPE_KIND
                           and provider.base_url == DASHSCOPE_ORIGIN and not provider.encrypted_key)
            if not model.enabled or not (providers.available(provider) or pending_key):
                raise HTTPException(422, "请选择已启用且服务商可用的模型")
    values = data.model_dump()
    db.execute(insert(AIRoute).values(capability=capability, **values)
               .on_conflict_do_update(index_elements=[AIRoute.capability], set_=values))
    save(db, request, user, "route.update", capability)
    return {"capability": capability, **values}


@router.get("/routes/{capability}/available")
def available_route(capability: Capability, user: Reader, db: Db):
    return [{"model_id": model.id, "mock": provider.kind == "mock"}
            for model, provider in providers.route_models(db, capability)]


@router.get("/policies")
def list_policies(user: Reader, db: Db):
    return [{"capability": item.capability, "role": item.role, "daily_limit": item.daily_limit}
            for item in db.scalars(select(AIAccessPolicy).order_by(AIAccessPolicy.capability, AIAccessPolicy.role))]


@router.put("/policies/{capability}/{role}")
def set_policy(capability: Capability, role: Role, data: PolicyInput, request: Request, user: Writer, db: Db):
    values = data.model_dump()
    db.execute(insert(AIAccessPolicy).values(capability=capability, role=role, **values)
               .on_conflict_do_update(index_elements=[AIAccessPolicy.capability, AIAccessPolicy.role], set_=values))
    save(db, request, user, "policy.update", f"{capability}:{role}")
    return {"capability": capability, "role": role, **values}


@router.get("/audit")
def list_audit(user: Reader, db: Db):
    return [{"id": item.id, "actor_id": item.actor_id, "action": item.action, "target": item.target,
             "request_id": item.request_id, "created_at": item.created_at}
            for item in db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id).limit(100))]


def email_view(db):
    connection = mail.settings(db.get(EmailSettings, 1))
    outlook = db.get(OutlookMailSettings, 1)
    hosts = mail.allowed_hosts()
    return {"configured": bool(connection.host), "source": "admin" if connection.managed else "environment",
            "host": connection.host, "port": connection.port, "sender": connection.sender,
            "username": connection.username, "starttls": connection.starttls, "password_set": bool(connection.password),
            "allowed_hosts": hosts, "allowed_ports": mail.MANAGED_PORTS,
            "ports_by_host": {host: mail.managed_ports(host) for host in hosts},
            "outlook": {"redirect_uri": outlook_mail.redirect_uri(),
                        "sender": outlook.sender if outlook else None, "client_id": outlook.client_id if outlook else None}}


@router.get("/email")
def email_config(user: Writer, db: Db):
    return email_view(db)


@router.put("/email")
def update_email(data: EmailSettingsInput, request: Request, user: Writer, db: Db):
    host = data.host.lower().rstrip(".")
    if host not in mail.allowed_hosts() or data.port not in mail.managed_ports(host):
        raise HTTPException(422, "请选择服务器批准的 SMTP 主机及其加密端口")
    password = data.password.get_secret_value() if data.password is not None else None
    if not data.username.isascii() or not data.username.isprintable():
        raise HTTPException(422, "SMTP 用户名格式无效")
    if password is not None and (not password.isascii() or not password.isprintable() or password != password.strip()):
        raise HTTPException(422, "SMTP 授权码格式无效")

    stored = db.get(EmailSettings, 1, with_for_update=True)
    current = mail.settings(stored)
    if password is None:
        same_connection = (host, data.port, data.username) == (current.host, current.port, current.username)
        if not same_connection or not current.password:
            raise HTTPException(422, "首次配置或更换连接时，请重新填写 SMTP 授权码")
        encrypted_password = current.password if current.managed else providers.encrypt(current.password)
    else:
        encrypted_password = providers.encrypt(password)

    values = {"host": host, "port": data.port, "username": data.username, "sender": data.sender,
              "encrypted_password": encrypted_password}
    if stored is None:
        inserted = db.scalar(insert(EmailSettings).values(id=1, **values).on_conflict_do_nothing()
                             .returning(EmailSettings.id))
        if inserted is None:
            raise HTTPException(409, "邮件配置已被其他操作更新，请刷新页面")
    else:
        for key, value in values.items():
            setattr(stored, key, value)
    save(db, request, user, "email.update", "smtp")
    return email_view(db)


@router.post("/email/outlook/start")
def start_outlook(data: OutlookStartInput, request: Request, user: Writer):
    limit("admin-outlook-connect", str(user.id), 10, 600)
    url = outlook_mail.start(request.cookies[COOKIE], data.client_id, data.client_secret.get_secret_value(), data.sender)
    return {"authorization_url": url}


@router.post("/email/outlook/connect")
def connect_outlook(data: OutlookConnectInput, request: Request, user: Writer, db: Db):
    try:
        sender = outlook_mail.connect(db, request.cookies[COOKIE], data.state, data.code.get_secret_value())
    except outlook_mail.OutlookError as exc:
        raise HTTPException(422, str(exc)) from exc
    save(db, request, user, "email.outlook.connect", "outlook")
    return {"sender": sender}


@router.delete("/email/outlook", status_code=204)
def disconnect_outlook(request: Request, user: Writer, db: Db):
    db.execute(delete(OutlookMailSettings).where(OutlookMailSettings.id == 1))
    save(db, request, user, "email.outlook.disconnect", "outlook")


@router.post("/email/test")
def test_email(request: Request, user: Writer, db: Db):
    limit("admin-email-test", str(user.id), 5, 3600)
    try:
        mail.send_test(db, user.email)
    except mail.DeliveryError as exc:
        save(db, request, user, "email.test.failed", user.id)
        return {"ok": False, "reason": str(exc)}
    else:
        save(db, request, user, "email.test.ok", user.id)
        return {"ok": True}


@router.get("/video-usage")
def video_usage(user: Reader, db: Db):
    rows = db.execute(select(VideoJob.status, func.count()).where(
        VideoJob.created_at >= today()
    ).group_by(VideoJob.status))
    return dict(rows.all())


@router.get("/ai-usage")
def ai_usage(user: Reader, db: Db):
    rows = db.execute(select(
        AIInvocation.capability, AIInvocation.model_id, AIModel.label,
        func.count(), func.count().filter(AIInvocation.succeeded),
        func.avg(AIInvocation.elapsed_ms), func.sum(AIInvocation.tokens), func.sum(AIInvocation.estimated_usd),
    ).outerjoin(AIModel).where(AIInvocation.created_at >= today()).group_by(
        AIInvocation.capability, AIInvocation.model_id, AIModel.label,
    ).order_by(AIInvocation.capability, AIModel.label)).all()
    return [{"capability": capability, "model_id": model_id, "label": label, "calls": count, "succeeded": succeeded,
             "mean_ms": round(float(mean)), "tokens": tokens,
             "estimated_usd": float(cost) if cost is not None else None}
            for capability, model_id, label, count, succeeded, mean, tokens, cost in rows]
