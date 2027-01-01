import json
from types import SimpleNamespace
from unittest.mock import MagicMock
from urllib.error import HTTPError
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from test_analyzer import sample_pdf

from app import jobs, operations, retrieval, study
from app.config import Settings
from app.db import Base
from app.main import create_app


def signup(client, name):
    return UUID(client.post("/auth/signup", json={
        "email": f"{name}@example.org", "password": "production-test-123",
    }).json()["id"])


@pytest.fixture
def services(tmp_path, monkeypatch):
    redis = pytest.importorskip("fakeredis").FakeRedis()
    settings = Settings(database_url=f"sqlite:///{tmp_path}/prod.db")
    app = create_app(settings)
    app.state.redis = redis
    Base.metadata.create_all(app.state.engine)
    monkeypatch.setattr(study, "embed", lambda settings, texts, **kw: [[1.0] for _ in texts])
    with TestClient(app, headers={"X-PrepPilot": "1"}) as client:
        yield app, client, redis


def test_post_limit_after_auth(services):
    app, client, redis = services
    app.state.settings.ai_requests_per_minute = 1
    body = {"question": "Explain"}
    assert client.post("/study/ask", json=body).status_code == 401
    assert not redis.keys()
    uid = signup(client, "limit")
    assert client.post("/study/ask", json=body).status_code == 404
    denied = client.post("/study/ask", json=body)
    assert denied.status_code == 429 and int(denied.headers["Retry-After"]) > 0
    assert redis.ttl(f"pp:limit:{uid}") > 0
    client.post("/auth/logout")
    signup(client, "other")
    assert client.post("/study/ask", json=body).status_code == 404


def test_verified_sse_and_cache(services, monkeypatch):
    app, client, redis = services
    signup(client, "chat")
    files = {"file": ("notes.pdf", sample_pdf())}
    answer = "Python " * 12
    calls = []

    def retrieve(db, uid, doc, query, vector):
        calls.append(doc)
        return [retrieval.Passage(uuid4(), doc, "notes.pdf", 1, "Skills: Python", 0.9)]

    monkeypatch.setattr(study, "retrieve", retrieve)
    monkeypatch.setattr(study, "generate", lambda *args: json.dumps({
        "claims": [dict(answer=answer, source=1, quote="Skills: Python")]
    }))
    doc = client.post("/study/documents", files=files).json()
    body = {"document_id": doc["id"], "question": "Skills?"}
    headers = {"Idempotency-Key": "study-stream"}
    result = client.post("/study/ask/stream", json=body, headers=headers)
    assert result.headers["content-type"].startswith("text/event-stream")
    frames = [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith("data: ")]
    assert len(frames) == 3
    replay = client.post("/study/ask", json=body, headers=headers)
    assert replay.json() == frames[-1]
    assert "".join(frame["claim"]["answer"] for frame in frames[:-1]) == answer
    cached = client.post("/study/ask", json=body).json()
    assert cached["turn"]["claims"] == frames[-1]["turn"]["claims"]
    assert cached["turn"]["id"] != frames[-1]["turn"]["id"]
    assert len(calls) == 1
    [key] = redis.keys("pp:answer:*")
    assert 0 < redis.ttl(key) <= app.state.settings.cache_ttl_seconds
    redis.set(key, b"corrupted")
    assert client.post("/study/ask", json=body).status_code == 200
    assert len(calls) == 2
    follow = dict(question="Skills?", chat_id=cached["chat"]["id"],
                  previous_turn_id=cached["turn"]["id"])
    assert client.post("/study/ask", json=follow).status_code == 200
    assert len(calls) == 3
    client.post("/auth/logout")
    signup(client, "neighbor")
    assert client.post("/study/ask/stream", json=body).status_code == 404
    body["document_id"] = client.post("/study/documents", files=files).json()["id"]
    monkeypatch.setattr(study, "generate", lambda *args: '{"claims":[]}')
    assert client.post("/study/ask", json=body).json()["turn"]["claims"] == []
    assert len(calls) == 4 and len(redis.keys("pp:answer:*")) == 2


def test_background_lifecycle(services):
    app, client, redis = services
    app.state.queue = MagicMock()
    uid = signup(client, "worker")
    files = {"file": ("notes.pdf", sample_pdf())}
    response = client.post("/study/documents", files=files)
    assert response.status_code == 202
    job = response.json()["job_id"]
    path = "/study/jobs/" + job
    assert app.state.queue.send_task.call_args.kwargs["args"] == [str(uid), job]
    assert client.get(path).json()["status"] == "queued"
    for _ in range(2):
        jobs.process(app.state.engine, app.state.settings, redis, uid, UUID(job))
    assert not redis.keys("pp:pdf:*:data")
    assert client.get(path).json()["document"]["pages"] == 1
    assert len(client.get("/study").json()["documents"]) == 1
    client.post("/auth/logout")
    signup(client, "outsider")
    assert client.get(path).status_code == 404
    app.state.queue.send_task.side_effect = ConnectionError()
    assert client.post("/study/documents", files=files).status_code == 503
    assert not redis.keys("pp:pdf:*:data")


def test_retries_and_usage(monkeypatch, caplog):
    caplog.set_level("INFO", logger="preppilot")
    settings = Settings(gemini_api_key="private", gemini_embedding_usd_per_million=1)
    fake = MagicMock()
    call = fake.return_value.__enter__.return_value.models.embed_content
    call.side_effect = [TimeoutError(), SimpleNamespace(
        embeddings=[SimpleNamespace(values=[1.0] * retrieval.DIMENSIONS)],
        usage_metadata=SimpleNamespace(prompt_token_count=10, total_token_count=10)
    )]
    monkeypatch.setattr(retrieval.genai, "Client", fake)
    assert retrieval.embed(settings, ["private"])
    assert call.call_count == 2
    assert "input_tokens=10" in caplog.text and "estimated_usd=1e-05" in caplog.text
    assert "private" not in caplog.text
    fail = MagicMock(side_effect=HTTPError("https://example.org", 403, "denied", {}, None))
    with pytest.raises(HTTPError):
        operations.provider_call(fail)
    assert fail.call_count == 1


def test_copied_quote_cannot_support_invented_quantity(monkeypatch):
    source = retrieval.Passage(uuid4(), uuid4(), "limits.pdf", 2, "Expires after 10 days.", 0.8)
    monkeypatch.setattr(study, "generate", lambda *args: json.dumps({
        "claims": [dict(answer="Expires after 90 days.", source=1, quote=source.content)]
    }))
    with pytest.raises(study.HTTPException) as error:
        study.grounded(None, "When?", [], [source])
    assert error.value.status_code == 502
    with pytest.raises(ValueError):
        study.Ask(question="When?", previous_turn_id=uuid4())


def test_redis_failure_policy(services, monkeypatch):
    app, client, redis = services
    signup(client, "offline")
    monkeypatch.setattr(redis, "pipeline", MagicMock(side_effect=ConnectionError))
    assert client.post("/study/ask", json={"question": "Explain"}).status_code == 503
    monkeypatch.setattr(redis, "get", MagicMock(side_effect=ConnectionError))
    assert operations.cached(redis, app.state.settings, "key", study.VerifiedAnswer) is None
    assert client.post("/auth/logout").status_code == 204
