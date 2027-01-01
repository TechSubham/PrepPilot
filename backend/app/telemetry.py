"""Full-response timing, bounded cross-replica p95 and optional OTLP export."""
import json
import logging
import math
import time
from collections import defaultdict
from contextvars import ContextVar
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import HTTPException
from opentelemetry import trace
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders

request_id = ContextVar("request_id", default=None)
active_store = ContextVar("active_store", default=None)
active_tracer = ContextVar("active_tracer", default=trace.get_tracer("preppilot"))
WINDOW = 300
MAX_SAMPLES = 10000
KEY = "pp:latency:v1"


class JsonLog(logging.Formatter):
    def format(self, record):
        event, _, detail = record.getMessage().partition(" ")
        fields = dict(
            time=datetime.fromtimestamp(record.created, UTC).isoformat(),
            level=record.levelname, event=event, request_id=request_id.get(),
        )
        span = trace.get_current_span().get_span_context()
        if span.is_valid:
            fields["trace_id"] = format(span.trace_id, "032x")
        # Existing provider events use fixed names and key=value metadata only.
        for entry in detail.split():
            name, sep, value = entry.partition("=")
            if sep:
                fields[name] = value
        fields.update(getattr(record, "fields", {}))
        return json.dumps(fields, separators=(",", ":"))


log = logging.getLogger("preppilot")
log.setLevel(logging.INFO)
if not log.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLog())
    log.addHandler(handler)


def tracing(settings):
    if not settings.otel_exporter_otlp_endpoint:
        return None
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    provider = TracerProvider(resource=Resource.create({"service.name": "preppilot-api"}))
    endpoint = settings.otel_exporter_otlp_endpoint.rstrip("/") + "/v1/traces"
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=endpoint, timeout=4)))
    return provider


def observe(store, method, route, status, ms):
    now = time.time()
    sample = json.dumps([method, route, status, round(ms, 2), uuid4().hex])
    with store.pipeline() as pipe:
        pipe.zadd(KEY, {sample: now})
        pipe.zremrangebyscore(KEY, "-inf", now - WINDOW)
        pipe.zremrangebyrank(KEY, 0, -MAX_SAMPLES - 1)
        pipe.expire(KEY, WINDOW)
        pipe.execute()


def latency(store):
    if store is None:
        raise HTTPException(503, "Shared metrics require Redis.")
    try:
        samples = store.zrangebyscore(KEY, time.time() - WINDOW, "+inf")
    except Exception:
        raise HTTPException(503, "Metrics unavailable.") from None
    groups = defaultdict(list)
    for sample in samples:
        method, route, status, ms, _ = json.loads(sample)
        groups["all"].append(ms)
        groups[f"{method} {route}"].append(ms)
    return {
        "window_seconds": WINDOW,
        "sample_limit": MAX_SAMPLES,
        "routes": {name: {"count": len(values),
                          "p95_ms": sorted(values)[math.ceil(len(values) * .95) - 1]}
                   for name, values in groups.items()},
    }


class Monitor:
    """Wrap ASGI send so a streaming response is timed through its final chunk."""

    def __init__(self, app, tracer):
        self.app = app
        self.tracer = tracer

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        start = time.monotonic()
        method = scope["method"]
        store = scope["app"].state.redis
        token = request_id.set(uuid4().hex)
        bound = active_store.set(store)
        tracer_token = active_tracer.set(self.tracer)
        status = 500

        async def output(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                headers = MutableHeaders(scope=message)
                headers["Cache-Control"] = "no-store"
                headers["X-Request-ID"] = request_id.get()
            await send(message)

        parent = TraceContextTextMapPropagator().extract(Headers(scope=scope))
        try:
            with self.tracer.start_as_current_span(
                method, context=parent, kind=trace.SpanKind.SERVER,
                record_exception=False, set_status_on_exception=False,
            ) as span:
                try:
                    await self.app(scope, receive, output)
                except Exception as exc:
                    status = 500
                    log.error("request_failed error=%s", type(exc).__name__)
                    raise
                finally:
                    route = getattr(scope.get("route"), "path", "unknown")
                    span.update_name(f"{method} {route}")
                    span.set_attributes({"http.request.method": method, "http.route": route,
                                         "http.response.status_code": status})
                    if status >= 500:
                        span.set_status(trace.StatusCode.ERROR)
                    ms = (time.monotonic() - start) * 1000
                    log.info("request", extra={"fields": dict(method=method, route=route,
                             status=status, elapsed_ms=round(ms, 2))})
                    if (store is not None and route not in ("/health", "/ready", "unknown")
                            and status != 401 and method != "OPTIONS"):
                        try:
                            await run_in_threadpool(observe, store, method, route, status, ms)
                        except Exception:
                            log.warning("latency_record_failed")
        finally:
            active_store.reset(bound)
            active_tracer.reset(tracer_token)
            request_id.reset(token)
