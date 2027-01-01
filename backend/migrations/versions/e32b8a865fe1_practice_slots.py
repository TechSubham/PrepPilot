"""One upcoming mock interview slot per account."""
import sqlalchemy as sa
from alembic import op

revision = "e32b8a865fe1"
down_revision = "d7818a32bc11"


def upgrade():
    op.create_table(
        "practice_slots",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("practice_slots")
