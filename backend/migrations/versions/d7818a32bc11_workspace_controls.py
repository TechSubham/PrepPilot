"""Server-controlled roles, idempotency receipts and list indexes."""
import sqlalchemy as sa
from alembic import op

revision = "d7818a32bc11"
down_revision = "c491bcdf01a2"
tables = ("tasks", "documents", "study_chats", "agent_threads", "interviews", "skill_scores")


def upgrade():
    op.add_column("users", sa.Column("role", sa.String(16), nullable=False, server_default="student"))
    op.create_table(
        "submission_receipts",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("operation", sa.String(32), primary_key=True),
        sa.Column("key", sa.String(128), primary_key=True),
        sa.Column("digest", sa.String(64), nullable=False),
        sa.Column("resource_id", sa.Uuid(), nullable=False),
    )
    for table in tables:
        op.create_index(f"ix_{table}_page", table, ["user_id", "created_at", "id"])
    op.create_index("ix_study_turns_page", "study_turns", ["chat_id", "created_at", "id"])


def downgrade():
    op.drop_index("ix_study_turns_page", "study_turns")
    for table in tables:
        op.drop_index(f"ix_{table}_page", table)
    op.drop_table("submission_receipts")
    op.drop_column("users", "role")
