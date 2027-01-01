from datetime import UTC, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import progress
from app.config import Settings
from app.db import Answer, Base, Evaluation, Interview, Question, Roadmap, SkillScore
from app.main import create_app


def test_local_schedule():
    # A plan created at 00:30 in India is still on day one at 18:00 local.
    plan = Roadmap(
        assessment={"scheduled_at": "2027-01-01T19:00:00+00:00"},
        schedule=[dict(day=1), dict(day=1), dict(day=2)],
    )
    now = datetime(2027, 1, 2, 18, tzinfo=ZoneInfo("Asia/Kolkata"))
    today = progress.today_plan(plan, now)
    assert [t["index"] for t in today["tasks"]] == [0, 1]
    assert progress.today_plan(plan, now + timedelta(hours=6))["tasks"][0]["index"] == 2
    assert not progress.today_plan(plan, now + timedelta(days=2))["tasks"]
    plan.assessment = {}
    plan.created_at = datetime(2027, 1, 1, 19)
    assert progress.today_plan(plan, now)["day"] == 1


def test_progress_and_revision(tmp_path, monkeypatch):
    settings = Settings(database_url=f"sqlite:///{tmp_path}/dashboard.db", groq_api_key="test", brave_search_api_key=None)
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with TestClient(app, headers={"X-PrepPilot": "1"}) as client:
        assert client.get("/progress").status_code == 401
        user = client.post("/auth/signup", json={
            "email": "test@example.org", "password": "long-test-password"
        }).json()
        uid = UUID(user["id"])
        assert client.get("/progress").json()["overall"] is None
        assert client.get("/progress?timezone=bad").status_code == 422
        now = datetime.now(UTC)
        with Session(app.state.engine) as db:
            for topic, score, days in [
                ("DBMS", 60, 3), ("dbms", 85, 2), ("Model Context Protocol", 75, 2),
                ("MCP", 60, 1), ("OS", 0, 1)
            ]:
                db.add(SkillScore(user_id=uid, score=score, topic=topic,
                                  created_at=now - timedelta(days=days)))
            db.add(Roadmap(user_id=uid, title="Engineer", assessment={
                "skills": [{"name": "OS", "practice": ["Trace a scheduler", "Compare threads"]}],
                "scheduled_at": now.isoformat(),
            }, schedule=[dict(day=1, completed=False, minutes=15, skill="OS", activity="Trace")]))
            interview = Interview(user_id=uid, title="Database", setup={"private": "sensitive"},
                                  report={"overall": 85}, ended_at=now)
            db.add(interview)
            db.flush()
            q = Question(interview_id=interview.id, prompt="Explain B-trees", topic="DBMS", position=0)
            db.add(q)
            db.flush()
            answer = Answer(question_id=q.id, response="private answer")
            db.add(answer)
            db.flush()
            db.add(Evaluation(answer_id=answer.id, score=85, feedback="Helpful", details={
                "missing": ["Index maintenance"], "feedback": "Good reasoning",
                "ideal_answer": "Explain the branching factor."
            }))
            db.commit()
        response = client.get("/progress")
        assert "sensitive" not in response.text
        data = response.json()
        assert data["overall"] == 48
        assert [point["score"] for point in data["trend"]] == [60, 80, 48]
        os, mcp, dbms = data["skills"]
        assert os["weak"] and os["previous"] is None and not mcp["weak"]
        assert mcp["previous"] == 75 and mcp["current"] == 60
        assert dbms["previous"] == 60 and dbms["current"] == 85
        assert data["history"][0]["score"] == 85
        path = "/roadmap/" + data["today"]["id"] + "/progress"
        client.patch(path, json={"index": 0, "completed": True})
        assert client.get("/progress").json()["today"]["tasks"][0]["completed"]

        def generate(settings, instruction, payload, schema):
            assert payload["missing"] == ["Index maintenance"]
            assert payload["previous"] == 60
            assert "private answer" not in str(payload)
            return dict(takeaway="Index writes", review=["Cost"], exercise="Test inserts")

        def revise(topic):
            return client.post("/progress/revision", json={"topic": topic})

        monkeypatch.setattr(progress, "ask_model", generate)
        assert revise("dbms").json()["generated"]

        def outage(*args):
            raise HTTPException(503)

        monkeypatch.setattr(progress, "ask_model", outage)
        notes = revise("DBMS").json()
        assert not notes["generated"] and "Index maintenance" in notes["review"]
        assert revise("OS").json()["exercise"] == "Trace a scheduler"
        client.post("/auth/logout")
        client.post("/auth/signup", json={
            "email": "second@example.org", "password": "long-test-password"
        })
        assert client.get("/progress").json() == {
            "overall": None, "today": None, "skills": [], "trend": [], "history": []
        }
        assert revise("DBMS").status_code == 404


def test_reel_links(monkeypatch):
    import json
    from io import BytesIO

    settings = Settings(brave_search_api_key="test")
    results = [
        {"url": "https://www.instagram.com/reel/abc_123/?tracking=123", "title": "DBMS"},
        {"url": "https://instagram.com/reel/abc_123", "title": "DBMS"},
        {"url": "https://instagram.com.attacker.net/reel/abc_123/", "title": "Wrong"},
        {"url": "https://instagram.com/p/abc_123/", "title": "Post"},
    ]

    class Search:
        def open(self, req, timeout):
            assert "DBMS" in req.full_url
            return BytesIO(json.dumps({"web": {"results": results}}).encode())

    monkeypatch.setattr(progress, "build_opener", lambda *args: Search())
    assert progress.recommended_reels(settings, "DBMS") == [
        {"url": "https://www.instagram.com/reel/abc_123/", "title": "DBMS"}
    ]
