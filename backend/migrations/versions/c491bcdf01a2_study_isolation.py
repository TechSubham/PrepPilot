"""Require transaction-scoped ownership for study records on PostgreSQL."""

from alembic import op

revision = "c491bcdf01a2"
down_revision = "b7d2e51f8a33"

OWNER = "user_id = NULLIF(current_setting('preppilot.user_id', true), '')::uuid"
POLICIES = {
    "documents": OWNER,
    "document_chunks": "EXISTS (SELECT 1 FROM documents d WHERE d.id = document_id)",
    "study_chats": f"({OWNER}) AND (document_id IS NULL OR EXISTS "
                   "(SELECT 1 FROM documents d WHERE d.id = document_id))",
    "study_turns": "EXISTS (SELECT 1 FROM study_chats c WHERE c.id = chat_id)",
}


def upgrade():
    if op.get_context().dialect.name != "postgresql":
        return
    for table, predicate in POLICIES.items():
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY owner_only ON {table} FOR ALL "
                   f"USING ({predicate}) WITH CHECK ({predicate})")


def downgrade():
    if op.get_context().dialect.name != "postgresql":
        return
    for table in reversed(POLICIES):
        op.execute(f"DROP POLICY owner_only ON {table}")
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
