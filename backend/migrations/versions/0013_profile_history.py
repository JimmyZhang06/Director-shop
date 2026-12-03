"""Add account display names and track project updates."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"


def upgrade():
    op.add_column("users", sa.Column("display_name", sa.String(80)))
    op.add_column("projects", sa.Column("updated_at", sa.DateTime(timezone=True)))
    op.execute("""
        UPDATE projects
        SET updated_at = activity.last_created
        FROM (
            SELECT project_id, MAX(created_at) AS last_created
            FROM creation_records
            WHERE status = 'ready'
            GROUP BY project_id
        ) AS activity
        WHERE projects.id = activity.project_id
    """)


def downgrade():
    op.drop_column("projects", "updated_at")
    op.drop_column("users", "display_name")
