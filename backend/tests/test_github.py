import base64
import json
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import github_client, github_server, interview
from app.config import Settings
from app.db import Base
from app.main import create_app

URL = "https://github.com/student/EasyEats.git"
CODE = "def place_order(cart):\n    return store.insert(cart)"


@pytest.mark.parametrize("url", [
    "", "https://github.com.attacker.org/a/b", "https://github.com/a/..",
    "https://user:pass@github.com/a/b", URL + "/tree/main", "http://github.com/a/b",
])
def test_invalid_repository(url):
    with pytest.raises(HTTPException) as error:
        github_client.read_repository(url)
    assert error.value.status_code == 422


def test_read_only():
    with pytest.raises(github_server.Problem):
        github_server.dispatch("tools/call", {"name": "push_files", "arguments": {}})


def test_interview_over_stdio(tmp_path, monkeypatch):
    # Keep the real MCP subprocess and replace only its outbound GitHub reads.
    paths = ["src/order.py", "src/payment.py", "src/.env.py", "vendor/lib.py",
             "node_modules/auth.js", "app.min.js", "credentials.py", "test_order.py",
             "keys/auth.py", "other.js", "large.py", "README.md"]
    tree = [
        dict(type="blob", mode="120000" if name == "other.js" else "100644",
             size=100000 if name == "large.py" else 100, path=name, sha=f"{i:040x}")
        for i, name in enumerate(paths)
    ]
    responses = {
        "commits/HEAD": {"sha": "a" * 40, "commit": {"tree": {"sha": "b" * 40}}},
        "git/trees/" + "b" * 40 + "?recursive=1": {"tree": tree},
        "git/blobs/" + "0" * 40: {"content": base64.b64encode(CODE.encode()).decode()},
        "git/blobs/" + f"{1:040x}": {"content": base64.b64encode(b'API_KEY = "hidden"').decode()},
    }
    script = Path(github_server.__file__).read_text()
    fake = f"""
def get(repo, resource, limit):
    assert repo == 'student/EasyEats'
    return {responses!r}[resource]
"""
    (tmp_path / "github_server.py").write_text(script.replace('if __name__', fake + '\nif __name__'))
    monkeypatch.setattr(github_client, "__file__", str(tmp_path / "github_client.py"))
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path}/test.db"))
    Base.metadata.create_all(app.state.engine)
    questions = iter([
        ("Why use place_order for this?", "invented.py", "Orders"),
        ("How does place_order store a cart?", "src/order.py", "Storage"),
        ("Can place_order handle simultaneous retries safely?", "src/order.py", "Concurrency"),
    ])
    seen = []

    def generate(settings, instruction, text, schema):
        data = json.loads(text)
        if schema is interview.CodeQuestion:
            seen.append(data["context"])
            question, path, topic = next(questions)
            return json.dumps(dict(question=question, source_path=path, topic=topic,
                                   symbol="place_order", expected_points=["insert", "cart"]))
        assert schema is interview.Grade
        seen.append(data["source_snapshot"])
        return json.dumps(dict({k: 85 for k in interview.WEIGHTS}, strengths=[], missing=[],
                               feedback="Correct about src/order.py and place_order.",
                               ideal_answer="It inserts the cart."))

    monkeypatch.setattr(interview, "generate", generate)
    with TestClient(app, headers={"X-PrepPilot": "1"}) as client:
        client.post("/auth/signup", json={"email": "a@example.org", "password": "interview-test-1"})
        setup = dict(kind="github", role="Developer", difficulty="medium")
        assert client.post("/interviews", json=setup).status_code == 422
        response = client.post("/interviews", json={**setup, "repository_url": URL})
        assert response.status_code == 201, response.text
        session = response.json()
        assert session["source"]["files"] == {"src/order.py": 1}
        assert "store.insert" not in response.text
        assert session["turns"][0]["question"].startswith("[src/order.py]")
        (tmp_path / "github_server.py").unlink()
        path = "/interviews/" + session["id"]
        turn = client.get(path).json()["turns"][0]
        reply = client.post(path + "/answers", json={
            "question_id": turn["id"], "answer": "It inserts into the store."
        })
        assert reply.json()["turns"][0]["score"] == 85, reply.text
        assert len(seen) == 4 and all(context == seen[0] for context in seen)
        assert seen[0]["files"]["src/order.py"]["code"] == CODE
