"""Track model timing, reported tokens and estimated generation spend."""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"


def upgrade():
    op.create_table(
        "ai_invocations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("model_id", sa.Uuid(), sa.ForeignKey("ai_models.id")),
        sa.Column("capability", sa.String(32), nullable=False),
        sa.Column("succeeded", sa.Boolean(), nullable=False),
        sa.Column("elapsed_ms", sa.Integer(), nullable=False),
        sa.Column("tokens", sa.Integer()),
        sa.Column("estimated_usd", sa.Numeric(14, 8)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ai_invocations_created_at", "ai_invocations", ["created_at"])


def downgrade():
    op.drop_table("ai_invocations")
