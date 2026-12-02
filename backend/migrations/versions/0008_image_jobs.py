"""Persist image tasks, their input assets and keyframe review status."""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade():
    op.create_table(
        "image_jobs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_key", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("shot_id", sa.String(48), nullable=False),
        sa.Column("model_id", sa.Uuid(), sa.ForeignKey("ai_models.id"), nullable=False),
        sa.Column("model_path", sa.String(160), nullable=False),
        sa.Column("provider_id", sa.Uuid(), sa.ForeignKey("ai_providers.id"), nullable=False),
        sa.Column("source_asset_id", sa.Uuid(), sa.ForeignKey("assets.id")),
        sa.Column("asset_id", sa.Uuid(), sa.ForeignKey("assets.id")),
        sa.Column("prompt", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("review", sa.String(20), nullable=False),
        sa.Column("remote_id", sa.String(100)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("next_poll", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("project_id", "user_id", "request_key"),
    )
    op.create_index("ix_image_jobs_project_id", "image_jobs", ["project_id"])
    op.create_index("ix_image_jobs_status", "image_jobs", ["status"])


def downgrade():
    op.drop_table("image_jobs")
