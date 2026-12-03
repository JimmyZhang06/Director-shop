from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import JSON, CheckConstraint, Date, DateTime, ForeignKey, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    display_name: Mapped[str | None] = mapped_column(String(80))
    password_hash: Mapped[str] = mapped_column(String(255))
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    platform_role: Mapped[str | None] = mapped_column(String(32))
    suspended: Mapped[bool] = mapped_column(default=False)


class Challenge(Base):
    __tablename__ = "email_challenges"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    purpose: Mapped[str] = mapped_column(String(16), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(default=0)
    pending_password_hash: Mapped[str | None] = mapped_column(String(255))


class LoginSession(Base):
    __tablename__ = "sessions"
    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Workspace(Base):
    __tablename__ = "workspaces"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))


class Membership(Base):
    __tablename__ = "workspace_memberships"
    __table_args__ = (
        CheckConstraint("role IN ('workspace_owner','workspace_admin','creator','editor','viewer')"),
    )
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(32))


class Provider(Base):
    __tablename__ = "ai_providers"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    kind: Mapped[str] = mapped_column(String(32))
    base_url: Mapped[str | None] = mapped_column(String(512))
    encrypted_key: Mapped[str | None] = mapped_column(Text)
    timeout_seconds: Mapped[int]
    enabled: Mapped[bool]


class AIModel(Base):
    __tablename__ = "ai_models"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    provider_id: Mapped[UUID] = mapped_column(ForeignKey("ai_providers.id"), index=True)
    label: Mapped[str] = mapped_column(String(120))
    model_id: Mapped[str] = mapped_column(String(160))
    capability: Mapped[str] = mapped_column(String(32))
    parameters: Mapped[dict] = mapped_column(JSON)
    enabled: Mapped[bool]


class AIRoute(Base):
    __tablename__ = "ai_routes"
    capability: Mapped[str] = mapped_column(String(32), primary_key=True)
    primary_model_id: Mapped[UUID] = mapped_column(ForeignKey("ai_models.id"))
    fallback_model_id: Mapped[UUID | None] = mapped_column(ForeignKey("ai_models.id"))


class AIAccessPolicy(Base):
    __tablename__ = "ai_access_policies"
    capability: Mapped[str] = mapped_column(String(32), primary_key=True)
    role: Mapped[str] = mapped_column(String(32), primary_key=True)
    daily_limit: Mapped[int]


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(64))
    target: Mapped[str] = mapped_column(String(128))
    request_id: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class EmailSettings(Base):
    __tablename__ = "email_settings"
    __table_args__ = (CheckConstraint("id = 1", name="email_settings_singleton"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    host: Mapped[str] = mapped_column(String(253))
    port: Mapped[int]
    username: Mapped[str] = mapped_column(String(320))
    sender: Mapped[str] = mapped_column(String(254))
    encrypted_password: Mapped[str] = mapped_column(Text)


class OutlookMailSettings(Base):
    __tablename__ = "outlook_mail_settings"
    __table_args__ = (CheckConstraint("id = 1", name="outlook_mail_settings_singleton"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    client_id: Mapped[UUID]
    sender: Mapped[str] = mapped_column(String(254))
    encrypted_client_secret: Mapped[str] = mapped_column(Text)
    encrypted_refresh_token: Mapped[str] = mapped_column(Text)


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), index=True)
    title: Mapped[str] = mapped_column(String(120))
    preset: Mapped[str] = mapped_column(String(16))
    revision: Mapped[int]
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class ProjectHistoryRemoval(Base):
    __tablename__ = "project_history_removals"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)


class StoryboardVersion(Base):
    __tablename__ = "storyboard_versions"
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    number: Mapped[int] = mapped_column(primary_key=True)
    shots: Mapped[list] = mapped_column(JSON)
    label: Mapped[str] = mapped_column(String(64))


class CreationSession(Base):
    __tablename__ = "creation_sessions"
    __table_args__ = (UniqueConstraint("created_by", "request_key", name="creation_session_request"),)

    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    request_key: Mapped[UUID | None]
    idea: Mapped[str] = mapped_column(Text)
    brief: Mapped[dict] = mapped_column(JSON)
    confirmed_script_id: Mapped[UUID | None]
    confirmed_storyboard_id: Mapped[UUID | None]


class CreationRecord(Base):
    __tablename__ = "creation_records"

    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True)
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20))
    expected_revision: Mapped[int]
    source_script_id: Mapped[UUID | None]
    request: Mapped[dict] = mapped_column(JSON)
    result: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ConversationTurn(Base):
    __tablename__ = "conversation_turns"
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    request_key: Mapped[UUID]
    prompt: Mapped[str] = mapped_column(Text)
    reply: Mapped[str] = mapped_column(Text)
    mock: Mapped[bool]
    operations: Mapped[list] = mapped_column(JSON)
    __table_args__ = (UniqueConstraint("project_id", "request_key"),)


class ChatUsage(Base):
    __tablename__ = "chat_usage"
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    requests: Mapped[int]


class VideoJob(Base):
    __tablename__ = "video_jobs"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), index=True)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), index=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    request_key: Mapped[UUID]
    version: Mapped[int]
    shot_id: Mapped[str] = mapped_column(String(48))
    prompt: Mapped[str] = mapped_column(Text)
    provider_id: Mapped[UUID] = mapped_column(ForeignKey("ai_providers.id"))
    model_id: Mapped[UUID | None] = mapped_column(ForeignKey("ai_models.id"))
    model_path: Mapped[str | None] = mapped_column(String(160))
    keyframe_asset_id: Mapped[UUID | None] = mapped_column(ForeignKey("assets.id"))
    asset_id: Mapped[UUID | None] = mapped_column(ForeignKey("assets.id"))
    duration_seconds: Mapped[int | None]
    aspect_ratio: Mapped[str | None] = mapped_column(String(5))
    status: Mapped[str] = mapped_column(String(20), index=True)
    remote_id: Mapped[str | None] = mapped_column(String(100))
    video_url: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    next_poll: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    __table_args__ = (UniqueConstraint("project_id", "user_id", "request_key"),)


class ShopProfile(Base):
    __tablename__ = "shop_profiles"
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), primary_key=True)
    details: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Product(Base):
    __tablename__ = "products"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), index=True)
    details: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Asset(Base):
    __tablename__ = "assets"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), index=True)
    project_id: Mapped[UUID | None] = mapped_column(ForeignKey("projects.id"), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(120))
    storage_key: Mapped[str] = mapped_column(String(100), unique=True)
    mime_type: Mapped[str] = mapped_column(String(40))
    file_size: Mapped[int]
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ProductAsset(Base):
    __tablename__ = "product_assets"
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), primary_key=True)
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"), primary_key=True)


class ProjectBrief(Base):
    __tablename__ = "project_briefs"
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    details: Mapped[dict] = mapped_column(JSON)


class AgentRun(Base):
    __tablename__ = "agent_runs"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), index=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    request_key: Mapped[UUID]
    expected_revision: Mapped[int]
    input: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(32))
    prompt_version: Mapped[str] = mapped_column(String(40))
    model_id: Mapped[UUID | None] = mapped_column(ForeignKey("ai_models.id"))
    plan: Mapped[dict | None] = mapped_column(JSON)
    error_code: Mapped[str | None] = mapped_column(String(40))
    applied_revision: Mapped[int | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    __table_args__ = (UniqueConstraint("project_id", "user_id", "request_key"),)


class AgentToolCall(Base):
    __tablename__ = "agent_tool_calls"
    run_id: Mapped[UUID] = mapped_column(ForeignKey("agent_runs.id"), primary_key=True)
    sequence: Mapped[int] = mapped_column(primary_key=True)
    tool_name: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20))
    output_summary: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ReferenceAnalysis(Base):
    __tablename__ = "reference_analyses"
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(20))
    details: Mapped[dict | None] = mapped_column(JSON)
    model_id: Mapped[UUID | None] = mapped_column(ForeignKey("ai_models.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CapabilityUsage(Base):
    __tablename__ = "capability_usage"
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    capability: Mapped[str] = mapped_column(String(32), primary_key=True)
    requests: Mapped[int]


class ImageJob(Base):
    __tablename__ = "image_jobs"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"), index=True)
    workspace_id: Mapped[UUID] = mapped_column(ForeignKey("workspaces.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    request_key: Mapped[UUID]
    version: Mapped[int]
    shot_id: Mapped[str] = mapped_column(String(48))
    model_id: Mapped[UUID] = mapped_column(ForeignKey("ai_models.id"))
    model_path: Mapped[str] = mapped_column(String(160))
    provider_id: Mapped[UUID] = mapped_column(ForeignKey("ai_providers.id"))
    source_asset_id: Mapped[UUID | None] = mapped_column(ForeignKey("assets.id"))
    asset_id: Mapped[UUID | None] = mapped_column(ForeignKey("assets.id"))
    prompt: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), index=True)
    review: Mapped[str] = mapped_column(String(20), default="pending")
    remote_id: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    next_poll: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    __table_args__ = (UniqueConstraint("project_id", "user_id", "request_key"),)


class AIInvocation(Base):
    __tablename__ = "ai_invocations"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    model_id: Mapped[UUID | None] = mapped_column(ForeignKey("ai_models.id"))
    capability: Mapped[str] = mapped_column(String(32))
    succeeded: Mapped[bool]
    elapsed_ms: Mapped[int]
    tokens: Mapped[int | None]
    estimated_usd: Mapped[Decimal | None] = mapped_column(Numeric(14, 8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
