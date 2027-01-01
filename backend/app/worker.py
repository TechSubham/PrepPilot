"""Run with celery -A app.worker:app worker -l INFO."""
from uuid import UUID

from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from .config import Settings
from .jobs import TASK, process, queue
from .operations import redis_client

settings = Settings()
app = queue(settings)


@app.task(name=TASK, soft_time_limit=850, time_limit=900)
def index_document(user_id: str, job_id: str):
    engine = create_engine(settings.connection_url(), poolclass=NullPool, hide_parameters=True)
    try:
        with redis_client(settings) as store:
            process(engine, settings, store, UUID(user_id), UUID(job_id))
    finally:
        engine.dispose()
