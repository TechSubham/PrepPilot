"""adaptive mock interviews

Revision ID: a1f6c2d94e10
Revises: 45ce90d275b1
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a1f6c2d94e10"
down_revision: Union[str, Sequence[str], None] = "45ce90d275b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

Data = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
COLUMNS = [
    ("interviews", "setup", Data),
    ("interviews", "report", Data),
    ("questions", "difficulty", sa.String(length=10)),
    ("questions", "strategy", sa.String(length=20)),
    ("questions", "expected_points", Data),
    ("evaluations", "details", Data),
]


def upgrade() -> None:
    for table, name, kind in COLUMNS:
        op.add_column(table, sa.Column(name, kind, nullable=True))
    op.drop_index("ix_answers_question_id", table_name="answers")
    op.create_index("ix_answers_question_id", "answers", ["question_id"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_answers_question_id", table_name="answers")
    op.create_index("ix_answers_question_id", "answers", ["question_id"])
    for table, name, _ in reversed(COLUMNS):
        op.drop_column(table, name)
