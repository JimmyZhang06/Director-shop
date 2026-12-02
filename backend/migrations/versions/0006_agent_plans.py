"""Persist briefs, agent proposals and tool traces."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade():
    op.create_table("project_briefs",
                    sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id"), primary_key=True),
                    sa.Column("details", sa.JSON(), nullable=False))
    op.create_table(
        "agent_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_key", sa.Uuid(), nullable=False),
        sa.Column("expected_revision", sa.Integer(), nullable=False),
        sa.Column("input", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("prompt_version", sa.String(40), nullable=False),
        sa.Column("model_id", sa.Uuid(), sa.ForeignKey("ai_models.id")),
        sa.Column("plan", sa.JSON()),
        sa.Column("error_code", sa.String(40)),
        sa.Column("applied_revision", sa.Integer()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("project_id", "user_id", "request_key"),
    )
    op.create_index("ix_agent_runs_project_id", "agent_runs", ["project_id"])
    op.create_table(
        "agent_tool_calls",
        sa.Column("run_id", sa.Uuid(), sa.ForeignKey("agent_runs.id"), primary_key=True),
        sa.Column("sequence", sa.Integer(), primary_key=True),
        sa.Column("tool_name", sa.String(40), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("output_summary", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    for table in ("agent_tool_calls", "agent_runs", "project_briefs"):
        op.drop_table(table)
