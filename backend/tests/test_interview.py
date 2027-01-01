import json

from fastapi import HTTPException
from fastapi.testclient import TestClient
from langgraph.types import RetryPolicy
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import interview
from app.agents import interview_graph
from app.config import Settings
from app.db import Answer, Base, Question, SkillScore
from app.main import create_app

# Deliberately unrelated wording, so the repeat detector accepts each one.
QUESTIONS = [
    ("How does a database index speed up reads?", "Indexing"),
    ("Explain what happens during a TCP handshake.", "Networking"),
    ("Why might a goroutine leak in production?", "Concurrency"),
    ("Describe isolation levels using a bank transfer.", "Transactions"),
    ("When would you choose a message queue over HTTP?", "Messaging"),
]


def grade(value):
    return dict(
        {key: value for key in interview.WEIGHTS},
        feedback="Some feedback",
        strengths=[],
        missing=["locking"],
        ideal_answer="A better answer",
    )


def test_rules():
    step = interview.next_step
    assert step(75, "medium", 1) == ("advance", "hard")
    assert step(100, "hard", 2) == ("advance", "hard")
    assert step(74, "medium", 1) == ("follow_up", "medium")
    assert step(49, "medium", 1) == ("fundamental", "easy")
    assert step(10, "easy", 2) == ("switch", "easy")
    parts = dict(
        technical_correctness=100,
        completeness=0,
        practical_understanding=0,
        clarity=0,
    )
    assert interview.weighted(parts) == 40
    assert interview.repeated(
        "How does a database index speed up reads",
        ["How does a database index speed-up reads?"],
    )
    assert not interview.repeated(QUESTIONS[0][0], [QUESTIONS[1][0]])


def test_adaptive_interview(tmp_path, monkeypatch):
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path}/interview.db"))
    Base.metadata.create_all(app.state.engine)
    scores = iter([90, 60, 20])
    queue = iter(QUESTIONS)
    seen = []

    def fake(settings, instruction, text, schema):
        if schema is interview.Grade:
            return json.dumps(grade(next(scores)))
        if schema is interview.Narrative:
            return json.dumps(
                {"summary": "A solid attempt.", "strengths": [], "improvements": []}
            )
        seen.append(json.loads(text))
        question, topic = next(queue)
        return json.dumps(
            {"question": question, "topic": topic, "expected_points": ["a", "b"]}
        )

    monkeypatch.setattr(interview, "generate", fake)
    setup = {
        "kind": "technical",
        "role": "Backend engineer",
        "difficulty": "medium",
        "questions": 4,
    }
    with TestClient(app, headers={"X-PrepPilot": "1"}) as c:
        assert c.post("/interviews", json=setup).status_code == 401
        account = {"email": "a@example.org", "password": "interview-test-1"}
        c.post("/auth/signup", json=account)
        assert c.post("/interviews", json={**setup, "kind": "job"}).status_code == 409
        assert c.post("/interviews", json={**setup, "kind": "topic"}).status_code == 422

        state = c.post("/interviews", json=setup).json()
        path = "/interviews/" + state["id"]
        assert "expected_points" not in state["turns"][0]
        assert c.post(path + "/finish").status_code == 409

        def answer(current, **extra):
            body = {"question_id": current["turns"][-1]["id"], "answer": "Mine"}
            return c.post(path + "/answers", json={**body, **extra})

        strong = answer(state).json()
        assert strong["turns"][-1]["strategy"] == "advance"
        assert strong["turns"][-1]["difficulty"] == "hard"
        assert answer(state).status_code == 409  # stale resubmission

        average = answer(strong).json()
        assert average["turns"][-1]["strategy"] == "follow_up"
        assert average["turns"][-1]["topic"] == "Networking"

        weak = answer(average).json()  # second weak-or-average on one topic
        assert weak["turns"][-1]["strategy"] == "switch"
        assert weak["turns"][-1]["difficulty"] == "medium"

        done = answer(weak, answer="", skip=True).json()
        assert done["completed"]
        assert done["report"]["overall"] == (90 + 60 + 20 + 0) // 4 + 1
        assert done["report"]["weak_topics"] == ["Networking", "Transactions"]
        assert answer(weak).status_code == 409
        assert QUESTIONS[0][0] in seen[-1]["asked_questions"]

        with Session(app.state.engine) as db:
            assert db.scalar(select(func.count(Question.id))) == 4
            assert db.scalar(select(func.count(Answer.id))) == 4
            assert db.scalar(select(func.count(SkillScore.id))) == 3

        c.post("/auth/logout")
        c.post("/auth/signup", json={**account, "email": "b@example.org"})
        assert c.get(path).status_code == 404
        assert c.get("/interviews").json()["history"] == []


def test_failures_resume_from_checkpoint(tmp_path, monkeypatch):
    monkeypatch.setattr(
        interview_graph, "llm_retry", lambda: RetryPolicy(max_attempts=1)
    )
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path}/fail.db"))
    Base.metadata.create_all(app.state.engine)
    calls = []
    down = {interview.Grade}
    queue = iter(QUESTIONS)

    def fake(settings, instruction, text, schema):
        if schema in down:
            raise HTTPException(429, "Busy")
        calls.append(schema)
        if schema is interview.Grade:
            return json.dumps(grade(80))
        question, topic = next(queue)
        return json.dumps(
            {"question": question, "topic": topic, "expected_points": ["a", "b"]}
        )

    monkeypatch.setattr(interview, "generate", fake)
    with TestClient(app, headers={"X-PrepPilot": "1"}) as c:
        c.post(
            "/auth/signup",
            json={"email": "a@example.org", "password": "interview-test-1"},
        )
        state = c.post(
            "/interviews",
            json={"kind": "hr", "role": "Intern", "difficulty": "easy"},
        ).json()
        body = {"question_id": state["turns"][0]["id"], "answer": "Mine"}
        path = "/interviews/" + state["id"]

        # Scoring fails: the checkpoint keeps the submitted answer.
        assert c.post(path + "/answers", json=body).status_code == 429
        saved = c.get(path).json()
        assert saved["draft"] == "Mine" and saved["turns"][0]["answer"] is None

        # Scoring works but the next question fails: the score is kept.
        down.clear()
        down.add(interview.NewQuestion)
        assert c.post(path + "/answers", json=body).status_code == 429
        saved = c.get(path).json()
        assert saved["stalled"] and saved["turns"][0]["score"] == 80

        down.clear()
        calls.clear()
        resumed = c.post(path + "/resume").json()
        assert not resumed["stalled"] and len(resumed["turns"]) == 2
        assert calls == [interview.NewQuestion]  # not scored a second time

        # A lost checkpoint (or a Phase 6 interview) is rebuilt from the tables.
        app.state.interviews.checkpoints.get().delete_thread("interview:" + state["id"])
        body = {"question_id": resumed["turns"][1]["id"], "answer": "Again"}
        assert len(c.post(path + "/answers", json=body).json()["turns"]) == 3


def test_supervisor_routes_and_persists(tmp_path, monkeypatch):
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path}/chat.db"))
    Base.metadata.create_all(app.state.engine)
    routes = iter(["interview", "resume", "roadmap", "clarify"])
    monkeypatch.setattr(
        interview, "generate", lambda *args: json.dumps({"agent": next(routes)})
    )
    with TestClient(app, headers={"X-PrepPilot": "1"}) as c:
        account = {"email": "a@example.org", "password": "interview-test-1"}
        c.post("/auth/signup", json=account)
        chat = c.post("/assistant", json={"message": "Interview me"}).json()
        for text in ("My resume?", "What next?", "Hmm"):
            chat = c.post(
                "/assistant", json={"message": text, "thread_id": chat["id"]}
            ).json()
        path = "/assistant/" + chat["id"]
        saved = c.get(path).json()
        assert [m.get("agent") for m in saved["messages"][1::2]] == [
            "interview",
            "resume",
            "roadmap",
            "supervisor",
        ]
        assert not saved["pending"]
        c.post("/auth/logout")
        c.post("/auth/signup", json={**account, "email": "b@example.org"})
        assert c.get(path).status_code == 404
