import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", '["https://app.example.com"]')
    with TestClient(create_app(Settings())) as client:
        yield client


def test_health(client):
    response = client.get("/health", headers={"Origin": "https://app.example.com"})
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers["access-control-allow-origin"] == "https://app.example.com"


def test_unlisted_origin_gets_no_cors_permission(client):
    response = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("method, status", [("GET", 200), ("POST", 200), ("PUT", 400)])
def test_preflight(client, method, status):
    response = client.options(
        "/health",
        headers={
            "Origin": "https://app.example.com",
            "Access-Control-Request-Method": method,
        },
    )
    assert response.status_code == status
