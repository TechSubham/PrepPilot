from time import monotonic
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError

from . import analyzer, auth, interview, progress, roadmap, study, tasks
from .agents import supervisor
from .agents.interview_graph import InterviewGraph
from .agents.runtime import Checkpoints
from .config import Settings
from .jobs import queue
from .operations import log, redis_client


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

    @asynccontextmanager
    async def lifespan(api: FastAPI):
        yield
        if api.state.redis is not None:
            api.state.redis.close()
        if api.state.queue is not None:
            api.state.queue.close()
        checkpoints.close()
        engine.dispose()

    api = FastAPI(title="PrepPilot AI", lifespan=lifespan)
    api.state.settings = settings
    api.state.redis = redis_client(settings)
    api.state.queue = queue(settings) if settings.celery_broker_url else None
    api.state.engine = engine
    checkpoints = Checkpoints(settings)
    api.state.interviews = InterviewGraph(engine, settings, checkpoints)
    api.state.supervisor = supervisor.Supervisor(engine, settings, checkpoints)
    api.add_middleware(
        CORSMiddleware,
        allow_origins=[str(origin).rstrip("/") for origin in settings.cors_origins],
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["X-PrepPilot"],
        allow_credentials=True,
    )

    @api.middleware("http")
    async def prevent_caching(request: Request, call_next):
        start = monotonic()
        try:
            response = await call_next(request)
        except Exception as exc:
            log.error("request_failed method=%s error=%s", request.method, type(exc).__name__)
            raise
        route = getattr(request.scope.get("route"), "path", "unknown")
        log.info("request method=%s route=%s status=%d elapsed_ms=%.1f",
                 request.method, route, response.status_code, (monotonic() - start) * 1000)
        response.headers["Cache-Control"] = "no-store"
        return response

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
