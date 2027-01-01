"""Run with python -m evaluation.retrieval using a configured Neon and Gemini project."""

from uuid import uuid4

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import Document, DocumentChunk, User, scope_study
from app.retrieval import MODEL_TAG, embed, retrieve

PAGES = [
    "The Atlas scheduler retries a failed task three times, waiting 12 seconds between attempts. It then moves the task to a dead-letter queue.",
    "The Atlas web cache expires entries after 90 seconds. Each read refreshes the last-access timestamp but never extends expiry.",
    "Index ZX-417 is a partial index on active customer rows. Queries for inactive customers require a separate index.",
    "A B-tree keeps keys sorted and supports efficient range scans. A hash index supports equality comparisons.",
    "A database transaction is atomic when every change commits together or all changes roll back. This prevents partial transfers.",
    "The client connection pool permits 24 concurrent connections. Idle sockets close after 80 seconds.",
    "The Orion service backs up invoices every six hours and keeps snapshots for 30 days.",
    "Photosynthesis converts light energy into chemical energy in plants. Chlorophyll absorbs light.",
    "The job queue processes tasks in arrival order. An urgent lane is available only to administrators.",
    "Orion retries its email deliveries twice before logging the failure.",
]
CASES = [
    ("How often does Orion save copies of invoices?", 7),
    ("Which rows are covered by ZX-417?", 3),
    ("What is the Atlas retry delay?", 1),
    ("What prevents a bank transfer from being applied halfway?", 5),
    ("Which structure is suitable for searching between two values?", 4),
    ("How many simultaneous database connections are allowed?", 6),
    ("How long until an Atlas cache item expires?", 2),
    ("How do plants capture energy from the sun?", 8),
    ("Who can submit urgent work?", 9),
    ("How many times does Orion retry sending an email?", 10),
]


def main():
    settings = Settings()
    docs = embed(settings, PAGES)
    queries = embed(settings, [q for q, _ in CASES], query=True)
    engine = create_engine(settings.connection_url(migration=True))
    with Session(engine) as db:
        # This session always rolls back. It never reads or alters real user rows.
        user = User(email=f"{uuid4()}@example.invalid", password_hash="fixture")
        db.add(user)
        db.flush()
        scope_study(db, user.id)
        doc = Document(
            user_id=user.id,
            file_name="fixture.pdf",
            storage_key="test",
            digest="0" * 64,
            page_count=len(PAGES),
        )
        db.add(doc)
        db.flush()
        for i, (text, vector) in enumerate(zip(PAGES, docs, strict=True)):
            db.add(
                DocumentChunk(
                    document_id=doc.id,
                    content=text,
                    chunk_index=i,
                    page_number=i + 1,
                    embedding_model=MODEL_TAG,
                    embedding=vector,
                )
            )
        db.flush()
        ranks = []
        # The same high-similarity query must stay within the requested scope.
        assert not retrieve(db, uuid4(), doc.id, CASES[0][0], queries[0])
        assert not retrieve(db, user.id, uuid4(), CASES[0][0], queries[0])
        for (question, expected), vector in zip(CASES, queries, strict=True):
            hits = retrieve(db, user.id, None, question, vector)
            pages = [hit.page for hit in hits]
            rank = pages.index(expected) + 1 if expected in pages else None
            ranks.append(rank)
            print(question, expected, pages, rank)
        print(
            "Hit@1",
            ranks.count(1) / len(ranks),
            "Recall@5",
            sum(bool(r) for r in ranks) / len(ranks),
            "MRR@5",
            sum(1 / r for r in ranks if r) / len(ranks),
        )
        db.rollback()


if __name__ == "__main__":
    main()
