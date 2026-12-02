"""Bind video tasks to their selected model, reviewed keyframe and archived file."""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"


def upgrade():
    op.add_column("video_jobs", sa.Column("model_id", sa.Uuid(), sa.ForeignKey("ai_models.id")))
    op.add_column("video_jobs", sa.Column("model_path", sa.String(160)))
    op.add_column("video_jobs", sa.Column("keyframe_asset_id", sa.Uuid(), sa.ForeignKey("assets.id")))
    op.add_column("video_jobs", sa.Column("asset_id", sa.Uuid(), sa.ForeignKey("assets.id")))
    op.add_column("video_jobs", sa.Column("duration_seconds", sa.Integer()))
    op.add_column("video_jobs", sa.Column("aspect_ratio", sa.String(5)))


def downgrade():
    for name in ("aspect_ratio", "duration_seconds", "asset_id", "keyframe_asset_id", "model_path", "model_id"):
        op.drop_column("video_jobs", name)
