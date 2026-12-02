"""Add workspace shop profiles, products and cloud assets."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade():
    op.create_table("shop_profiles",
                    sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id"), primary_key=True),
                    sa.Column("details", sa.JSON(), nullable=False),
                    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False))
    op.create_table("products",
                    sa.Column("id", sa.Uuid(), primary_key=True),
                    sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id"), nullable=False),
                    sa.Column("details", sa.JSON(), nullable=False),
                    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False))
    op.create_index("ix_products_workspace_id", "products", ["workspace_id"])
    op.create_table("assets",
                    sa.Column("id", sa.Uuid(), primary_key=True),
                    sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id"), nullable=False),
                    sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id")),
                    sa.Column("kind", sa.String(32), nullable=False),
                    sa.Column("name", sa.String(120), nullable=False),
                    sa.Column("storage_key", sa.String(100), nullable=False, unique=True),
                    sa.Column("mime_type", sa.String(40), nullable=False),
                    sa.Column("file_size", sa.Integer(), nullable=False),
                    sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False))
    op.create_index("ix_assets_workspace_id", "assets", ["workspace_id"])
    op.create_index("ix_assets_project_id", "assets", ["project_id"])
    op.create_table("product_assets",
                    sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id"), primary_key=True),
                    sa.Column("asset_id", sa.Uuid(), sa.ForeignKey("assets.id"), primary_key=True))


def downgrade():
    for table in ("product_assets", "assets", "products", "shop_profiles"):
        op.drop_table(table)
