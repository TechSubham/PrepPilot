from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import OperationalError

from . import analyzer, auth, interview, practice, progress, roadmap, study, tasks
from .agents import supervisor
from .agents.interview_graph import InterviewGraph
from .agents.runtime import Checkpoints
from .config import Settings
from .db import User
from .jobs import queue
from .operations import redis_client
from .compression import BrotliJSON
from .telemetry import Monitor, active_tracer, latency, tracing


def create_app(settings: Settings) -> FastAPI:
    url = settings.connection_url()
    options = (
        {"prepare_threshold": None, "connect_timeout": 12}
        if url.get_backend_name() == "postgresql"
        else {}
    )
    engine = create_engine(
        url, pool_pre_ping=True, connect_args=options, hide_parameters=True
    )

    if engine.dialect.name == "postgresql":
        # Transaction-local settings work with pooled connections and leave DDL alone.
        @event.listens_for(engine, "begin")
        def query_deadlines(conn):
            conn.exec_driver_sql(
                "SELECT set_config('statement_timeout', '30s', true), "
                "set_config('lock_timeout', '5s', true)"
            ).close()

    provider = tracing(settings)

    @asynccontextmanager
    async def lifespan(api: FastAPI):
        yield
        if api.state.redis is not None:
            api.state.redis.close()
        if api.state.queue is not None:
            api.state.queue.close()
        checkpoints.close()
        engine.dispose()
        if provider:
            provider.shutdown()

    api = FastAPI(title="PrepPilot AI", lifespan=lifespan)
    api.state.settings = settings
    api.state.redis = redis_client(settings)
    api.state.queue = queue(settings) if settings.celery_broker_url else None
    api.state.engine = engine
    checkpoints = Checkpoints(settings)
    api.state.interviews = InterviewGraph(engine, settings, checkpoints)
    api.state.supervisor = supervisor.Supervisor(engine, settings, checkpoints, api.state.redis)
    try:
        import brotli
    except ImportError:
        if settings.app_env == "production":
            raise RuntimeError("Install requirements-production.txt to enable Brotli.") from None
    else:
        api.add_middleware(BrotliJSON, compress=brotli.compress)
    api.add_middleware(
        CORSMiddleware,
        allow_origins=[str(origin).rstrip("/") for origin in settings.cors_origins],
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["X-PrepPilot", "Idempotency-Key", "traceparent", "tracestate"],
        expose_headers=["X-Next-Offset", "X-Request-ID", "Retry-After"],
        allow_credentials=True,
    )

    api.add_middleware(
        Monitor, tracer=provider.get_tracer("preppilot") if provider else active_tracer.get(),
    )

    @api.get(
        "/admin/latency",
        dependencies=[Depends(auth.require_app_header), Depends(auth.require_admin)],
    )
    def metrics():
        return latency(api.state.redis)

    @api.get("/ready")
    def ready():
        try:
            with engine.connect() as conn:
                conn.execute(select(User.role).limit(0))
            if api.state.redis is not None:
                api.state.redis.ping()
        except Exception:
            raise HTTPException(503, "Dependencies unavailable.") from None
        return {"status": "ready"}

    @api.exception_handler(RequestValidationError)
    async def invalid_input(request: Request, exc: RequestValidationError):
        # Never reflect a submitted password in validation errors.
        error = exc.errors()[0]
        return JSONResponse(
            {"detail": f"{error['loc'][-1]}: {error['msg']}"}, status_code=422
        )

    @api.exception_handler(OperationalError)
    async def db_unavailable(request: Request, exc: OperationalError):
        return JSONResponse(
            {"detail": "Database unavailable. Try again shortly."}, status_code=503
        )

    api.include_router(auth.router)
    api.include_router(analyzer.router)
    api.include_router(tasks.router)
    api.include_router(roadmap.router)
    api.include_router(practice.router)
    api.include_router(progress.router)
    api.include_router(study.router)
    api.include_router(interview.router)
    api.include_router(supervisor.router)

    @api.get("/health")
    async def health() -> dict[str, Literal["ok"]]:
        """Check that the API process is responding."""
        return {"status": "ok"}

    return api


app = create_app(Settings())
