"""Cross-cutting API checks, plus an opt-in test on disposable CI services."""
import asyncio
import json
import os
import shutil
import subprocess
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import event, select, text
from sqlalchemy.orm import Session
from starlette.datastructures import Headers
from test_production import services, signup

from app import main, prepare, telemetry
from app.auth import COOKIE
from app.breaker import breaker
from app.compression import BrotliJSON
from app.config import Settings
from app.db import Base, Document, Interview, User, scope_study

HEADERS = {"X-PrepPilot": "1"}


def test_production_requires_shared_stores_and_enforces_https():
    settings = dict(app_env="production", database_url="postgresql://localhost/test",
                    redis_url="redis://localhost/0", celery_broker_url="redis://localhost/1")
    assert Settings(**settings).cookie_secure
    for key, invalid in [("database_url", "sqlite://"), ("redis_url", ""), ("celery_broker_url", "")]:
        with pytest.raises(ValidationError):
            Settings(**{**settings, key: invalid})


def test_readiness_is_distinct_from_liveness(services, monkeypatch):
    _, client, redis = services
    assert client.get("/ready").status_code == 200

    def unavailable():
        raise ConnectionError("private hostname")

    monkeypatch.setattr(redis, "ping", unavailable)
    response = client.get("/ready")
    assert response.status_code == 503 and "private hostname" not in response.text
    assert client.get("/health").status_code == 200


def test_pages_and_constant_query_count(services):
    app, client, _ = services
    uid = signup(client, "history")
    for i in range(21):
        assert client.post("/tasks", json={"title": f"Task {i}"}).status_code == 201
    first = client.get("/tasks")
    assert len(first.json()) == 20 and first.headers["X-Next-Offset"] == "20"
    last = client.get("/tasks?offset=20")
    assert len(last.json()) == 1 and "X-Next-Offset" not in last.headers
    assert len({row["id"] for row in first.json() + last.json()}) == 21
    for query in ("offset=-1", "limit=101", "limit=0"):
        assert client.get("/tasks?" + query).status_code == 422

    engine = app.state.engine
    with Session(engine) as db:
        db.add_all(Interview(user_id=uid, title=str(i), setup={"questions": 5},
                             report={"overall": 80}) for i in range(6))
        db.commit()
    statements = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        assert len(client.get("/interviews?limit=1").json()["history"]) == 1
        size = len(statements)
        statements.clear()
        rows = client.get("/interviews?limit=6").json()["history"]
        assert len(rows) == 6 and all(row["overall"] == 80 for row in rows)
        assert 0 < len(statements) == size
    finally:
        event.remove(engine, "before_cursor_execute", count)


def test_roles_request_limits_and_aggregate_latency(services):
    app, client, redis = services
    credentials = dict(email="roles@example.org", password="production-test-123")
    assert client.post("/auth/signup", json=dict(credentials, role="admin")).status_code == 422
    app.state.settings.auth_requests_per_minute = 1
    uid = signup(client, "roles")
    denied = client.post("/auth/login", json=credentials)
    assert denied.status_code == 429 and int(denied.headers["Retry-After"]) > 0
    assert client.get("/admin/latency").status_code == 403
    with Session(app.state.engine) as db:
        user = db.get(User, uid)
        assert user.role == "student" and user.password_hash.startswith("$argon2id$")
        user.role = "admin"
        db.commit()
        redis.delete(telemetry.KEY)
        for ms in range(1, 21):
            telemetry.observe(redis, "GET", "/tasks", 200, ms)
        result = client.get("/admin/latency").json()
        assert result["routes"]["GET /tasks"] == {"count": 20, "p95_ms": 19}
        user.role = "student"
        db.commit()
    assert client.get("/admin/latency").status_code == 403


def test_secure_cookie_and_json_log(tmp_path, monkeypatch):
    app = main.create_app(Settings(database_url=f"sqlite:///{tmp_path}/secure.db", cookie_secure=True))
    Base.metadata.create_all(app.state.engine)
    lines = []
    formatter = telemetry.JsonLog()
    monkeypatch.setattr(telemetry.log.handlers[0], "emit", lambda r: lines.append(formatter.format(r)))
    with TestClient(app, base_url="https://testserver", headers=HEADERS) as client:
        res = client.post("/auth/signup", json={"email": "secure@example.org", "password": "never-log-this"})
        assert res.status_code == 201
        cookie = res.headers["set-cookie"].lower()
        assert all(flag in cookie for flag in ("secure", "httponly", "samesite=strict"))
        record = json.loads(lines[-1])
        assert record["request_id"] == res.headers["X-Request-ID"]
        assert record["route"] == "/auth/signup" and record["status"] == 201
        assert all(x not in lines[-1] for x in ("never-log-this", "secure@example.org", client.cookies[COOKIE]))


def verify_replicas(a, b):
    first_uid = signup(a, uuid4().hex)
    b.cookies.set(COOKIE, a.cookies[COOKIE])
    headers = {"Idempotency-Key": uuid4().hex}
    body = {"title": "Task'); DELETE FROM users; --"}
    created = a.post("/tasks", json=body, headers=headers)
    assert created.status_code == 201 and created.json()["title"] == body["title"]
    assert b.post("/tasks", json=body, headers=headers).json() == created.json()
    assert b.get("/tasks").json() == [created.json()]
    assert b.post("/tasks", json={"title": "changed"}, headers=headers).status_code == 409
    assert a.post("/auth/logout").status_code == 204
    assert b.get("/tasks").status_code == 401
    b.cookies.clear()
    second_uid = signup(b, uuid4().hex)
    assert b.get("/tasks").json() == []
    assert b.post("/tasks", json=body, headers=headers).json()["id"] != created.json()["id"]
    return first_uid, second_uid


def test_shared_session_and_receipt(services):
    app, a, redis = services
    second = main.create_app(app.state.settings)
    second.state.redis = redis
    with TestClient(second, headers=HEADERS) as b:
        verify_replicas(a, b)


def test_postgres_redis_replicas(monkeypatch):
    for name, source in (("DATABASE_URL", "TEST_POSTGRES_URL"),
                         ("MIGRATION_DATABASE_URL", "TEST_POSTGRES_URL"),
                         ("REDIS_URL", "TEST_REDIS_URL")):
        url = os.getenv(source)
        if not url:
            pytest.skip("Requires disposable local Postgres and Redis services")
        assert urlsplit(url).hostname == "127.0.0.1"
        monkeypatch.setenv(name, url)
    prepare.main()
    first, second = main.create_app(Settings()), main.create_app(Settings())
    with TestClient(first, headers=HEADERS) as a, TestClient(second, headers=HEADERS) as b:
        assert a.get("/ready").status_code == 200
        owner, other = verify_replicas(a, b)
        assert telemetry.latency(second.state.redis)["routes"]["POST /tasks"]["count"] >= 3
        # CI migrates as postgres. Switch to a non-bypass read role inside a
        # transaction to verify the policy independently of ORM ownership filters.
        with Session(first.state.engine) as db:
            scope_study(db, owner)
            doc = Document(user_id=owner, file_name="private.pdf", storage_key=uuid4().hex)
            db.add(doc)
            db.flush()
            lookup = select(Document.id).where(Document.id == doc.id)
            db.execute(text("SET LOCAL ROLE pg_read_all_data"))
            assert db.scalar(lookup) == doc.id
            db.execute(text("SELECT set_config('preppilot.user_id', :uid, true)"), {"uid": str(other)})
            assert db.scalar(lookup) is None


def test_breaker_cooldown_and_single_recovery_probe(services):
    _, _, redis = services
    token = telemetry.active_store.set(redis)
    try:
        for _ in range(5):
            with pytest.raises(TimeoutError), breaker("groq", lambda e: True):
                raise TimeoutError
        with pytest.raises(HTTPException) as denied, breaker("groq", lambda e: True):
            pytest.fail("Circuit should be open")
        assert denied.value.status_code == 503
        redis.delete("pp:breaker:groq:open")
        with breaker("groq", lambda e: True):
            with pytest.raises(HTTPException), breaker("groq", lambda e: True):
                pytest.fail("Only one probe is permitted")
        assert not redis.keys("pp:breaker:groq:*")
    finally:
        telemetry.active_store.reset(token)


def test_brotli_negotiation():
    try:
        from brotli import compress, decompress
    except ImportError:
        if not shutil.which("brotli"):
            pytest.skip("Install the production compression dependency")

        def compress(data, quality):
            return subprocess.check_output(["brotli", "-q", str(quality), "-c"], input=data)

        def decompress(data):
            return subprocess.check_output(["brotli", "-d", "-c"], input=data)

    async def request(accept, content_type="application/json"):
        messages = []

        async def send(message):
            messages.append(message)

        response = JSONResponse({"value": "test" * 900}, media_type=content_type)
        scope = {"type": "http", "method": "GET", "headers": [(b"accept-encoding", accept)]}
        await BrotliJSON(response, compress)(scope, None, send)
        return Headers(scope=messages[0]), messages[1]["body"]

    headers, body = asyncio.run(request(b"gzip, br"))
    assert headers["Content-Encoding"] == "br" and int(headers["Content-Length"]) == len(body)
    other, raw = asyncio.run(request(b"br;q=0"))
    assert "Content-Encoding" not in other and decompress(body) == raw
    assert "Content-Encoding" not in asyncio.run(request(b"br", "text/event-stream"))[0]


def test_trace_uses_route_template(monkeypatch):
    sdk = pytest.importorskip("opentelemetry.sdk.trace")
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

    exporter = InMemorySpanExporter()
    provider = sdk.TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    monkeypatch.setattr(main, "tracing", lambda settings: provider)
    with TestClient(main.create_app(Settings()), headers=HEADERS) as client:
        resp = client.delete(f"/tasks/{uuid4()}?private=value")
        assert resp.status_code == 401
        span = exporter.get_finished_spans()[-1]
        assert span.name == "DELETE /tasks/{task_id}"
        assert "private" not in str(span.attributes)
