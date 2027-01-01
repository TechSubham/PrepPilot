from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import COOKIE
from app.config import Settings
from app.db import Base, User
from app.main import create_app

ALICE = {"email": "Alice@example.com", "password": "only-for-tests-123"}
BOB = {**ALICE, "email": "bob@example.com"}


@pytest.fixture
def client(tmp_path):
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path}/test.db"))
    Base.metadata.create_all(app.state.engine)
    with TestClient(app, headers={"X-PrepPilot": "1"}) as client:
        yield client


def test_session(client):
    assert client.get("/auth/me").status_code == 401
    result = client.post("/auth/signup", json=ALICE)
    assert result.status_code == 201
    assert result.json().keys() == {"id", "email"}
    assert "httponly" in result.headers["set-cookie"].lower()
    with Session(client.app.state.engine) as db:
        assert db.scalar(select(User.password_hash)).startswith("$argon2id$")
    assert (
        client.post(
            "/auth/signup", json={**ALICE, "email": "alice@example.com"}
        ).status_code
        == 409
    )
    token = client.cookies[COOKIE]
    assert client.post("/auth/logout").status_code == 204
    client.cookies.set(COOKIE, token)
    assert client.get("/auth/me").status_code == 401
    client.cookies.clear()
    assert (
        client.post(
            "/auth/login", json={**ALICE, "password": "wrong-password"}
        ).status_code
        == 401
    )
    assert client.post("/auth/login", json=ALICE).status_code == 200
    assert client.get("/auth/me").json() == result.json()


def test_invalid_tokens(client):
    client.post("/auth/signup", json=ALICE)
    secret = client.app.state.settings.jwt_secret.get_secret_value()
    claims = jwt.decode(
        client.cookies[COOKIE], secret, algorithms=["HS256"], audience="preppilot-web"
    )
    client.cookies.clear()
    for token in [
        jwt.encode(claims, "x" * 48),
        jwt.encode({**claims, "exp": datetime.now(UTC) - timedelta(seconds=5)}, secret),
        jwt.encode({**claims, "aud": "different-service"}, secret),
    ]:
        client.cookies.set(COOKIE, token)
        assert client.get("/tasks").status_code == 401


def test_task_isolation(client):
    assert client.get("/tasks").status_code == 401
    client.post("/auth/signup", json=ALICE)
    task = client.post("/tasks", json={"title": "Practice SQL"}).json()
    url = "/tasks/" + task["id"]
    assert client.patch(url, json={"completed": True}).json()["completed"]
    client.post("/auth/logout")
    client.post("/auth/signup", json=BOB)
    assert client.get("/tasks").json() == []
    assert client.patch(url, json={"completed": False}).status_code == 404
    assert client.delete(url).status_code == 404
    assert (
        client.post("/tasks", json={"title": "Test", "user_id": "fake"}).status_code
        == 422
    )
    client.post("/auth/login", json=ALICE)
    assert client.get("/tasks").json() == [{**task, "completed": True}]
    assert client.delete(url).status_code == 204


def test_header_and_validation(client):
    response = client.post("/auth/signup", json={**ALICE, "password": "shortpwd"})
    assert response.status_code == 422
    assert "shortpwd" not in response.text
    del client.headers["X-PrepPilot"]
    assert client.post("/auth/signup", json=ALICE).status_code == 422
