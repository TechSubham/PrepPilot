"""Only opaque job identifiers cross the broker. Staged PDFs expire in Redis."""

import json
from io import BytesIO
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from .db import scope_study
from .operations import log

TTL = 3600
TASK = "preppilot.index_pdf"


def queue(settings):
    from celery import Celery

    app = Celery("preppilot", broker=settings.celery_broker_url.get_secret_value())
    app.conf.update(
        task_default_queue="preppilot-pdf", task_ignore_result=True,
        accept_content=["json"], task_serializer="json", worker_prefetch_multiplier=1,
        task_acks_late=True, task_reject_on_worker_lost=True,
        broker_connection_timeout=5,
        broker_transport_options={
            "visibility_timeout": 1200, "max_retries": 1,
            "socket_connect_timeout": 5, "socket_timeout": 10,
        },
    )
    return app


def enqueue(store, sender, uid, name, raw):
    job = uuid4()
    key = f"pp:pdf:{uid}:{job}"
    try:
        with store.pipeline() as pipe:
            pipe.setex(key, TTL, json.dumps({"status": "queued"}))
            pipe.setex(key + ":data", TTL, raw)
            pipe.setex(key + ":name", TTL, name)
            pipe.execute()
        sender.send_task(TASK, args=[str(uid), str(job)], expires=TTL, retry=False)
    except Exception as exc:
        log.error("pdf_enqueue_failed error=%s", type(exc).__name__)
        try:
            store.delete(key, key + ":data", key + ":name")
        except Exception:
            log.warning("pdf_stage_cleanup_deferred")
        raise HTTPException(503, "Could not queue the PDF. Please retry.") from None
    return {"job_id": job, "status": "queued"}


def process(engine, settings, store, uid: UUID, job: UUID):
    from .study import index_pdf

    key = f"pp:pdf:{uid}:{job}"
    raw, name = store.mget(key + ":data", key + ":name")
    if not raw or not name:
        return  # Expired or already completed.
    store.setex(key, TTL, json.dumps({"status": "indexing"}))
    try:
        with Session(engine, expire_on_commit=False) as db:
            scope_study(db, uid)
            file = UploadFile(BytesIO(raw), filename=name.decode(), size=len(raw))
            doc = index_pdf(file, settings, uid, db)
        result = {"status": "ready", "document_id": str(doc["id"])}
    except HTTPException as exc:
        result = {"status": "failed", "detail": exc.detail}
    except Exception as exc:
        log.error("pdf_index_failed error=%s", type(exc).__name__)
        result = {"status": "failed", "detail": "PDF indexing failed. Retry the upload."}
    with store.pipeline() as pipe:
        pipe.setex(key, TTL, json.dumps(result))
        pipe.delete(key + ":data", key + ":name")
        pipe.execute()
