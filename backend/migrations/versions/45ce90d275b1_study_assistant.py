"""Page-aware retrieval and persistent study conversations."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "45ce90d275b1"
down_revision = "76cff3abe190"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("documents") as batch:
        batch.add_column(sa.Column("digest", sa.String(64)))
        batch.add_column(sa.Column("page_count", sa.Integer()))
        batch.create_unique_constraint(
            "uq_documents_owner_digest", ["user_id", "digest"]
        )
    op.add_column("document_chunks", sa.Column("page_number", sa.Integer()))
    op.create_table(
        "study_chats",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "document_id", sa.Uuid(), sa.ForeignKey("documents.id", ondelete="CASCADE")
        ),
        sa.Column("title", sa.String(100), nullable=False),
    )
    op.create_index("ix_study_chats_user_id", "study_chats", ["user_id"])
    op.create_table(
        "study_turns",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "chat_id",
            sa.Uuid(),
            sa.ForeignKey("study_chats.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column(
            "claims", sa.JSON().with_variant(JSONB(), "postgresql"), nullable=False
        ),
    )
    op.create_index("ix_study_turns_chat_id", "study_turns", ["chat_id"])


def downgrade():
    op.drop_table("study_turns")
    op.drop_table("study_chats")
    op.drop_column("document_chunks", "page_number")
    with op.batch_alter_table("documents") as batch:
        batch.drop_constraint("uq_documents_owner_digest", type_="unique")
        batch.drop_column("page_count")
        batch.drop_column("digest")
