"""Keep diagnostic questions and progress with each roadmap."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "76cff3abe190"
down_revision = "b4ec9d1728aa"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "roadmaps",
        sa.Column("assessment", sa.JSON().with_variant(JSONB(), "postgresql")),
    )


def downgrade():
    op.drop_column("roadmaps", "assessment")
