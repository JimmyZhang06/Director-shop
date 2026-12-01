"""Persist queued video tasks and quota reservations."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade():
    op.create_table(
        "video_jobs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_key", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("shot_id", sa.String(48), nullable=False),
        sa.Column("prompt", sa.Text(), nullable=False),
        sa.Column("provider_id", sa.Uuid(), sa.ForeignKey("ai_providers.id"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("remote_id", sa.String(100)),
        sa.Column("video_url", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("next_poll", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("project_id", "user_id", "request_key"),
    )
    for name in ("project_id", "workspace_id", "status"):
        op.create_index(f"ix_video_jobs_{name}", "video_jobs", [name])


def downgrade():
    op.drop_table("video_jobs")
