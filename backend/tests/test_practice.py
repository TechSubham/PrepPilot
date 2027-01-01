from datetime import UTC, datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import Settings
from app.db import Base
from app.main import create_app


def test_booking_is_private_and_rejects_stale_edits(tmp_path):
    api = create_app(Settings(database_url=f"sqlite:///{tmp_path}/practice.db"))
    Base.metadata.create_all(api.state.engine)
    headers = {"X-PrepPilot": "1"}
    with TestClient(api, headers=headers) as a, TestClient(api, headers=headers) as b:
        assert a.get("/practice").status_code == 401
        for client, name in [(a, "alpha"), (b, "beta")]:
            client.post("/auth/signup", json={"email": f"{name}@example.org", "password": "practice-test-123"})
        now = datetime.now(UTC)
        for invalid in (now.isoformat(), "2030-10-12T09:00", (now + timedelta(days=400)).isoformat()):
            assert a.patch("/practice", json={"starts_at": invalid, "previous": None}).status_code == 422
        first = (now + timedelta(hours=1)).astimezone(timezone(timedelta(hours=5, minutes=30)))
        payload = {"starts_at": first.isoformat(), "previous": None}
        saved = a.patch("/practice", json=payload)
        assert saved.status_code == 200
        assert datetime.fromisoformat(a.get("/practice").json()["starts_at"]) == first
        assert a.patch("/practice", json=payload).status_code == 409
        assert b.get("/practice").json()["starts_at"] is None
        cancel = {"previous": first.isoformat(), "starts_at": None}
        assert b.patch("/practice", json=cancel).status_code == 409
        later = (first + timedelta(hours=1)).isoformat()
        assert a.patch("/practice", json={**cancel, "starts_at": later}).status_code == 200
        assert a.patch("/practice", json=cancel).status_code == 409
        assert a.patch("/practice", json={**cancel, "previous": later}).status_code == 200
        assert a.get("/practice").json()["starts_at"] is None
