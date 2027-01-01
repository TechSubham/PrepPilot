"""Store validated job requirements."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "b4ec9d1728aa"
down_revision = "5d7b16fdad40"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "job_descriptions",
        sa.Column("requirements", sa.JSON().with_variant(JSONB(), "postgresql")),
    )


def downgrade():
    op.drop_column("job_descriptions", "requirements")
