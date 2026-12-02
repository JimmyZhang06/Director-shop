"""Store the administrator-managed SMTP connection."""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"


def upgrade():
    op.create_table(
        "email_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("host", sa.String(253), nullable=False),
        sa.Column("port", sa.Integer(), nullable=False),
        sa.Column("username", sa.String(320), nullable=False),
        sa.Column("sender", sa.String(254), nullable=False),
        sa.Column("encrypted_password", sa.Text(), nullable=False),
        sa.CheckConstraint("id = 1", name="email_settings_singleton"),
    )


def downgrade():
    op.drop_table("email_settings")
