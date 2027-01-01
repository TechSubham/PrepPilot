import json
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_analyzer import sample_pdf

from app import study
from app.config import Settings
from app.db import Base, Document, DocumentChunk
from app.main import create_app
from app.retrieval import CHUNK_SIZE, OVERLAP, Passage, chunks, rerank


def test_chunk_boundaries():
    page = "ab" * 450 + "\n\n" + "cd" * 500
    result = chunks(["", page, "x" * 2200])
    assert result[0] == (2, "ab" * 450)
    assert all(0 < len(text) <= CHUNK_SIZE for _, text in result)
    page3 = [text for i, text in result if i == 3]
    assert page3[0] + page3[1][OVERLAP:] == "x" * 2200
    assert chunks([" \x00 ", "A hyphen-\nated   word"]) == [(2, "A hyphenated word")]


def test_hybrid_and_abstention():
    a = Passage(uuid4(), uuid4(), "one", 1, "Cache policy", 0.81)
    b = Passage(uuid4(), uuid4(), "two", 2, "Cache code RX74", 0.77)
    c = Passage(uuid4(), uuid4(), "two", 3, "Cache code RX74", 0.75)
    d = Passage(uuid4(), uuid4(), "two", 4, "unrelated text", 0.1)
    assert rerank("cache RX74", [a, b, c, d], [b, c, a]) == [b, a]
    assert rerank("biology", [d], []) == []
    assert rerank("Summarize the main ideas", [d], []) == [d]
    assert study.grounded(None, "biology", [], []) == []


def test_unsupported_quote(monkeypatch):
    p = Passage(uuid4(), uuid4(), "one", 1, "The limit is ten.", 0.9)
    outputs = iter(
        [
            '{"claims":[{"answer":"10","source":2,"quote":"The limit is ten."}]}',
            '{"claims":[{"answer":"20","source":1,"quote":"The limit is twenty."}]}',
        ]
    )
    monkeypatch.setattr(study, "generate", lambda *args: next(outputs))
    with pytest.raises(HTTPException) as err:
        study.grounded(None, "limit?", [], [p])
    assert err.value.status_code == 502


def test_study_flow(tmp_path, monkeypatch):
    app = create_app(
        Settings(database_url=f"sqlite:///{tmp_path}/test.db", gemini_api_key=None)
    )
    Base.metadata.create_all(app.state.engine)
    calls = []

    def embedding(settings, texts, **kwargs):
        calls.append(texts)
        return [[1.0, 0.0] for _ in texts]

    monkeypatch.setattr(study, "embed", embedding)
    passages = [Passage(uuid4(), uuid4(), "notes.pdf", 1, "Skills: Python", 0.7)]
    monkeypatch.setattr(study, "retrieve", lambda *args: passages)
    prompts = []

    def reply(settings, prompt, data, schema):
        prompts.append(json.loads(data))
        return '{"claims":[{"answer":"Python","source":1,"quote":"Skills: Python"}]}'

    monkeypatch.setattr(study, "generate", reply)
    with TestClient(app, headers={"X-PrepPilot": "1"}) as c:
        assert c.get("/study").status_code == 401

        def signup(email):
            assert (
                c.post(
                    "/auth/signup", json=dict(email=email, password="test-only-secret")
                ).status_code
                == 201
            )

        signup("student@example.com")
        for question in ("    ", "a\x00b", "a" * 1201):
            assert c.post("/study/ask", json={"question": question}).status_code == 422
        files = {"file": ("notes.pdf", sample_pdf())}
        assert (
            c.post("/study/documents", files={"file": ("fake.pdf", b"bad")}).status_code
            == 415
        )
        doc = c.post("/study/documents", files=files).json()
        assert doc["pages"] == 1
        assert c.post("/study/documents", files=files).json() == doc
        assert len(calls) == 1
        with Session(app.state.engine) as db:
            assert len(db.scalars(select(Document)).all()) == 1
            assert db.scalar(select(DocumentChunk.page_number)) == 1
        first = c.post(
            "/study/ask", json=dict(question="Which skills?", document_id=doc["id"])
        ).json()
        chat = first["chat"]["id"]
        assert first["turn"]["claims"][0]["quote"] == "Skills: Python"
        follow = dict(
            question="What about it?",
            chat_id=chat,
            previous_turn_id=first["turn"]["id"],
        )
        assert c.post("/study/ask", json=follow).status_code == 200
        assert prompts[-1]["history"] == [
            {"question": "Which skills?", "answer": "Python"}
        ]
        assert "Which skills?" in calls[-1][0]
        assert c.post("/study/ask", json=follow).status_code == 409
        history = c.get("/study/chats/" + chat).json()
        assert [item["question"] for item in history] == [
            "Which skills?",
            "What about it?",
        ]
        c.post("/auth/logout")
        signup("other@example.com")
        assert c.get("/study").json() == dict(chats=[], documents=[])
        assert c.get("/study/chats/" + chat).status_code == 404
        assert c.post("/study/ask", json=follow).status_code == 404
        assert (
            c.post(
                "/study/ask", json=dict(question="Show notes", document_id=doc["id"])
            ).status_code
            == 404
        )
