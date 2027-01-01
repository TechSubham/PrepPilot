import json
import os
from unittest.mock import MagicMock
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import pytest
from test_analyzer import sample_pdf
from test_production import services, signup

from app import retrieval, study
from app.study_cache import MAX_CANDIDATES, StudyCache


def vector(x=1.0, y=0.0):
    return [x, y] + [0.0] * (retrieval.DIMENSIONS - 2)


@pytest.fixture
def notes(services, monkeypatch):
    app, client, redis = services
    uid = signup(client, "semantic")
    doc = client.post("/study/documents", files={"file": ("notes.pdf", sample_pdf())}).json()
    embed = MagicMock(return_value=[vector()])
    retrieve = MagicMock(return_value=[
        retrieval.Passage(uuid4(), UUID(doc["id"]), "notes.pdf", 1, "Skills: Python", 0.9)
    ])
    generate = MagicMock(return_value=json.dumps({
        "claims": [{"answer": "Python", "source": 1, "quote": "Skills: Python"}]
    }))
    monkeypatch.setattr(study, "embed", embed)
    monkeypatch.setattr(study, "retrieve", retrieve)
    monkeypatch.setattr(study, "generate", generate)
    return app, client, redis, uid, doc["id"], embed, retrieve, generate


def test_paraphrase_sse_exact_and_miss(notes):
    app, client, redis, uid, doc, embed, retrieve, generate = notes
    body = {"document_id": doc, "question": "Which skills are listed?"}
    first = client.post("/study/ask", json=body).json()["turn"]
    assert first["claims"][0]["document_id"] == doc
    assert client.post("/study/ask", json=body).json()["turn"]["claims"] == first["claims"]
    assert embed.call_count == 1
    embed.return_value = [vector(8, 1)]  # cosine ~0.992, different magnitude
    paraphrase = dict(body, question="What abilities do the notes mention?")
    result = client.post("/study/ask/stream", json=paraphrase)
    saved = json.loads(result.text.split("event: done\ndata: ")[1])["turn"]
    assert saved["question"] == paraphrase["question"]
    assert saved["claims"] == first["claims"] and saved["id"] != first["id"]
    assert embed.call_count == 2 and retrieve.call_count == generate.call_count == 1
    [index] = redis.keys("pp:semantic:*")
    assert 0 < redis.ttl(index) <= app.state.settings.cache_ttl_seconds
    assert redis.llen(index) == 1  # No chained semantic hits
    embed.return_value = [vector(0, 1)]
    assert client.post("/study/ask", json=dict(body, question="Which languages?")).is_success
    assert retrieve.call_count == generate.call_count == 2


def test_learning_agent_reuses_all_materials_only(notes, monkeypatch):
    app, client, redis, uid, doc, embed, retrieve, generate = notes
    agent = app.state.supervisor
    monkeypatch.setattr(agent, "store", redis)
    monkeypatch.setattr(agent, "_beat", lambda config: None)
    body = {"question": "Which skills are listed?"}
    assert client.post("/study/ask", json=dict(body, document_id=doc)).is_success
    state = {"user_id": str(uid), "messages": [{"role": "user", "content": "List the skills"}]}
    assert "Python" in agent.learning(state, {})["messages"][0]["content"]
    assert generate.call_count == 2
    assert client.post("/study/ask", json=body).is_success
    assert generate.call_count == 2
    state["messages"].insert(0, {"role": "assistant", "content": "Prior context"})
    agent.learning(state, {})
    assert generate.call_count == 3


def test_isolation_and_guardrails(notes):
    app, client, redis, uid, doc, embed, retrieve, generate = notes
    settings = app.state.settings
    source = dict(store=redis, settings=settings, uid=uid, doc_id=doc,
                  documents=[(doc, "v1")], history=[], prompt=study.INSTRUCTION)
    original = StudyCache(**source, question="Explain indexing")
    answer = study.VerifiedAnswer(claims=[study.Citation(
        answer="Index", quote="Index", page=1, chunk_id="chunk", document_id=doc, file_name="n.pdf"
    )])
    original.remember(answer, vector())
    question = "What is an index?"

    def lookup(**changes):
        candidate = StudyCache(**(source | {"question": question} | changes))
        return candidate.similar(vector(), study.VerifiedAnswer)

    assert lookup() == answer.model_dump()["claims"]
    for changes in (dict(uid=uuid4()), dict(doc_id=None), dict(documents=[(doc, "v2")]),
                    dict(history=[{"question": "prior"}]), dict(prompt="changed"),
                    dict(settings=settings.model_copy(update={"groq_model": "other"})),
                    dict(settings=settings.model_copy(update={"semantic_cache_enabled": False}))):
        assert lookup(**changes) is None
    for other in ("Why use an index?", "Explain indexing without keys", "Explain indexing on page 2",
                  "Compare indexing and scanning", "Explain C++", "Explain indexing in 3 lines"):
        assert lookup(question=other) is None
    assert original.similar(vector(), study.VerifiedAnswer) is None
    changed = StudyCache(**source, question=question)
    for bad in ([], [1], vector(0, 0), vector(float("nan")), vector(float("inf")), vector(0.94, 0.34)):
        assert changed.similar(bad, study.VerifiedAnswer) is None
    redis.expire(original.key, 0)
    assert lookup() is None  # An expired answer cannot be reused.


def test_corruption_capacity_and_outage(notes, monkeypatch):
    app, client, redis, uid, doc, embed, retrieve, generate = notes
    def ask(question):
        response = client.post("/study/ask", json={"question": question})
        assert response.is_success
        return response.json()["turn"]["claims"]

    generate.return_value = '{"claims":[]}'
    assert ask("What skills are listed?") == []
    assert not redis.keys("pp:semantic:*")
    generate.return_value = '{"claims":[{"answer":"Python","source":1,"quote":"Skills: Python"}]}'
    assert ask("Which skills are listed?")
    [index] = redis.keys("pp:semantic:*")
    entry = redis.lindex(index, 0)
    redis.lset(index, 0, bytes([entry[0] ^ 1]) + entry[1:])
    assert ask("What abilities are listed?")
    assert generate.call_count == 3
    for key in redis.keys("pp:answer:*"):
        redis.set(key, b"corrupt")
    assert ask("List the skills")
    assert generate.call_count == 4
    redis.lpush(index, *([entry] * MAX_CANDIDATES))
    monkeypatch.setattr(redis, "lrange", MagicMock(side_effect=ConnectionError))
    assert ask("Which skills were mentioned?")
    assert generate.call_count == 5
    assert redis.llen(index) == MAX_CANDIDATES


@pytest.fixture
def cache_store(services):
    # CI provides an isolated Redis 7 service. Keep local runs offline.
    url = os.getenv("TEST_REDIS_URL")
    if not url:
        yield services[2]
        return
    from redis import Redis

    assert urlsplit(url).hostname == "127.0.0.1"
    with Redis.from_url(url, socket_timeout=3, socket_connect_timeout=2) as store:
        yield store


def test_closest_match_and_expiry(services, cache_store):
    settings = services[0].state.settings
    uid = uuid4()

    def cache(question):
        return StudyCache(cache_store, settings, uid, None, [("doc", "v1")], [], question, "prompt")

    def answer(text):
        return study.VerifiedAnswer(claims=[study.Citation(
            answer=text, quote="Document quote", page=1, chunk_id="chunk",
            document_id="doc", file_name="notes.pdf",
        )])

    best = cache("Explain TCP")
    best.remember(answer("closest"), vector(3, 0))
    cache("Describe TCP").remember(answer("recent"), vector(1, 0.25))
    assert cache("Define UDP").similar(vector(), study.VerifiedAnswer) is None
    query = cache("What is TCP?")
    assert query.similar(vector(), study.VerifiedAnswer)[0]["answer"] == "closest"
    settings.semantic_cache_threshold = 0.9999
    assert query.similar(vector(1, 0.1), study.VerifiedAnswer) is None
    assert 0 < cache_store.ttl(query.index) <= settings.cache_ttl_seconds
    cache_store.expire(query.index, 0)
    assert query.similar(vector(), study.VerifiedAnswer) is None
    assert best.exact(study.VerifiedAnswer)[0]["answer"] == "closest"
