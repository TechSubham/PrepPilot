import json
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import roadmap
from app.config import Settings
from app.db import Base, JobDescription, Resume
from app.main import create_app


def test_diagnostic_to_roadmap(tmp_path, monkeypatch):
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path}/plan.db"))
    Base.metadata.create_all(app.state.engine)
    items = [
        dict(
            prompt=f"Question {i}",
            options=list("abcd"),
            correct=i,
            practice=f"Exercise {i}",
        )
        for i in range(3)
    ]
    monkeypatch.setattr(
        roadmap, "generate", lambda *args: json.dumps({"questions": items})
    )
    with TestClient(app, headers={"X-PrepPilot": "1"}) as c:
        assert c.get("/roadmap").status_code == 401
        uid = UUID(
            c.post(
                "/auth/signup",
                json={"email": "one@example.org", "password": "roadmap-test-123"},
            ).json()["id"]
        )
        assert c.get("/roadmap").status_code == 409
        with Session(app.state.engine) as db:
            db.add(
                Resume(
                    user_id=uid,
                    file_name="r.pdf",
                    parsed_data={
                        "skills": [" py "],
                        "projects": [{"technologies": ["React.js"]}],
                    },
                )
            )
            db.add(
                JobDescription(
                    user_id=uid,
                    title="Engineer",
                    description="Sample",
                    requirements={
                        "required_skills": ["Python", "Docker"],
                        "preferred_skills": ["docker", "react"],
                    },
                )
            )
            db.commit()
        initial = c.get("/roadmap").json()
        assert [s["matched"] for s in initial["skills"]] == [True, False, True]
        headers = {"Idempotency-Key": "practice-plan"}
        created = c.post("/roadmap", headers=headers).json()
        assert c.post("/roadmap", headers=headers).json() == created
        path = "/roadmap/" + created["id"]
        budget = {"days": 4, "minutes": 47}
        assert c.post(path + "/schedule", json=budget).status_code == 409
        for i, answers in enumerate([[0, 1, 2], [-1, -1, 2], [0, 1, 3]]):
            quiz = c.post(path + "/quiz").json()
            assert set(quiz["questions"][0]) == {"prompt", "options"}
            payload = {"index": i, "choices": answers}
            result = c.post(path + "/answers", json=payload).json()
            assert c.post(path + "/answers", json=payload).status_code == 409
        assert [s["score"] for s in result["skills"]] == [100, 33, 67]
        assert [s["priority"] for s in result["skills"]] == ["Low", "High", "Medium"]
        plan = c.post(path + "/schedule", json=budget).json()["schedule"]
        assert plan[0]["skill"] == "Docker"
        assert plan[0]["minutes"] > plan[-1]["minutes"]
        for day in range(1, 5):
            assert sum(t["minutes"] for t in plan if t["day"] == day) == 47
        change = {"index": 0, "completed": True}
        assert c.patch(path + "/progress", json=change).status_code == 200
        assert c.get("/roadmap").json()["schedule"][0]["completed"]
        c.post("/auth/logout")
        c.post(
            "/auth/signup",
            json={"email": "two@example.org", "password": "roadmap-test-234"},
        )
        assert c.patch(path + "/progress", json=change).status_code == 404
