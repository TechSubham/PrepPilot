"""agent threads and workflow leases

Revision ID: b7d2e51f8a33
Revises: a1f6c2d94e10
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b7d2e51f8a33"
down_revision: Union[str, Sequence[str], None] = "a1f6c2d94e10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def lease_columns():
    return [
        sa.Column("lock_token", sa.String(length=36), nullable=True),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade() -> None:
    for column in lease_columns():
        op.add_column("interviews", column)
    op.create_table(
        "agent_threads",
        sa.Column("title", sa.String(length=100), nullable=False),
        *lease_columns(),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("(CURRENT_TIMESTAMP)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_agent_threads_user_id", "agent_threads", ["user_id"])


def downgrade() -> None:
    op.drop_table("agent_threads")
    op.drop_column("interviews", "locked_until")
    op.drop_column("interviews", "lock_token")
