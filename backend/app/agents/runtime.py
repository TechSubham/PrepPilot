"""Checkpointer, per-thread lease and retry rules shared by the graphs."""

from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from threading import Lock
from uuid import UUID, uuid4

from fastapi import HTTPException
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.types import RetryPolicy
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from sqlalchemy import or_, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

# Allow for structured-output corrections and bounded provider retries.
LEASE = timedelta(minutes=6)


# Tenacity owns model retries. Replaying a failed node here would multiply calls.
def db_retry() -> RetryPolicy:
    # Safe because every writing node is idempotent.
    return RetryPolicy(max_attempts=3, initial_interval=0.5, retry_on=OperationalError)


def refresh(engine, model, row_id: str, token: str) -> None:
    """Extend our lease, or stop if another request has taken over."""
    with Session(engine) as db:
        found = db.execute(
            update(model)
            .where(model.id == UUID(row_id), model.lock_token == token)
            .values(locked_until=datetime.now(UTC) + LEASE)
        ).rowcount
        db.commit()
    if not found:
        raise HTTPException(409, "Another request took over. Reload and try again.")


@contextmanager
def lease(engine, model, row_id: UUID):
    """One graph run per thread, without holding a database lock or connection."""
    token = str(uuid4())
    now = datetime.now(UTC)
    with Session(engine) as db:
        claimed = db.execute(
            update(model)
            .where(
                model.id == row_id,
                or_(model.locked_until.is_(None), model.locked_until < now),
            )
            .values(lock_token=token, locked_until=now + LEASE)
        ).rowcount
        db.commit()
    if not claimed:
        raise HTTPException(409, "Still working on your last request. Try shortly.")
    try:
        yield token
    finally:
        with Session(engine) as db:
            db.execute(
                update(model)
                .where(model.id == row_id, model.lock_token == token)
                .values(lock_token=None, locked_until=None)
            )
            db.commit()


class Checkpoints:
    """Postgres checkpointer, opened on first use. SQLite (tests) uses memory."""

    def __init__(self, settings):
        self.settings = settings
        self.saver = None
        self.pool = None
        self.lock = Lock()

    def get(self):
        with self.lock:
            if self.saver is None:
                self.saver = self._open()
            return self.saver

    def _open(self):
        url = self.settings.connection_url()
        if url.get_backend_name() != "postgresql":
            return InMemorySaver()

        def dsn(value):
            return value.set(drivername="postgresql").render_as_string(
                hide_password=False
            )

        # In production app.prepare runs DDL once, before traffic reaches any replica.
        if self.settings.app_env != "production":
            direct = dsn(self.settings.connection_url(migration=True))
            with PostgresSaver.from_conn_string(direct) as setup:
                setup.setup()
        self.pool = ConnectionPool(
            dsn(url),
            min_size=1,
            max_size=5,
            open=True,
            check=ConnectionPool.check_connection,  # Neon drops idle connections.
            kwargs={
                "autocommit": True,
                "prepare_threshold": None,
                "row_factory": dict_row,
            },
        )
        return PostgresSaver(self.pool)

    def close(self):
        if self.pool:
            self.pool.close()
