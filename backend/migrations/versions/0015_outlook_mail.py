"""Persist the authorized Outlook sender."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"


def upgrade():
    op.create_table(
        "outlook_mail_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("client_id", sa.Uuid(), nullable=False),
        sa.Column("sender", sa.String(254), nullable=False),
        sa.Column("encrypted_client_secret", sa.Text(), nullable=False),
        sa.Column("encrypted_refresh_token", sa.Text(), nullable=False),
        sa.CheckConstraint("id = 1", name="outlook_mail_settings_singleton"),
    )


def downgrade():
    op.drop_table("outlook_mail_settings")
