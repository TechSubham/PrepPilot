import json
from io import BytesIO
from urllib.error import HTTPError

from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import analyzer
from app.config import Settings
from app.db import Base, JobDescription
from app.main import create_app


def sample_pdf():
    writer = PdfWriter()
    page = writer.add_blank_page(600, 800)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(
        b"BT /F1 12 Tf 50 700 Td (Skills: Python; candidate@example.org) Tj ET"
    )
    page[NameObject("/Contents")] = writer._add_object(stream)
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_groq_schema_retry(monkeypatch):
    settings = Settings(groq_api_key="test-only-key")
    calls = []
    profile = {
        "skills": ["Python"],
        "projects": [],
        "education": {"degree": None, "branch": None},
    }

    def urlopen(request, timeout):
        payload = json.loads(request.data)
        calls.append(payload)
        assert request.full_url == "https://api.groq.com/openai/v1/chat/completions"
        assert payload["response_format"]["json_schema"]["strict"] is True
        if len(calls) == 1:
            raise HTTPError(request.full_url, 400, "Invalid output", {},
                            BytesIO(b'{"error":{"code":"json_validate_failed"}}'))
        return BytesIO(json.dumps({"choices": [{"message": {"content": json.dumps(profile)}}]}).encode())

    monkeypatch.setattr(analyzer, "urlopen", urlopen)
    result = analyzer.extract(settings, "Skills: Python", analyzer.ResumeProfile, "Extract profile.")
    assert result == profile
    assert len(calls) == 2


def test_analyzer_flow(tmp_path, monkeypatch):
    settings = Settings(
        database_url=f"sqlite:///{tmp_path}/test.db", gemini_api_key=None, groq_api_key=None
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    resume = {
        "skills": ["Python"],
        "projects": [],
        "education": {"degree": None, "branch": None},
    }
    job = {
        "title": "Engineer",
        "required_skills": ["Python"],
        "preferred_skills": [],
        "experience": [],
        "education": [],
        "responsibilities": [],
    }
    with TestClient(app, headers={"X-PrepPilot": "1"}) as c:
        assert c.get("/api/resume/profile").status_code == 401
        assert (
            c.post(
                "/auth/signup",
                json={"email": "first@example.com", "password": "test-password-123"},
            ).status_code
            == 201
        )
        upload = c.post("/api/resume/upload", files={"file": ("cv.pdf", sample_pdf())})
        assert upload.status_code == 201
        info = upload.json()
        assert "Python" in info["text"] and "@" not in info["text"]
        assert c.post("/api/resume/analyze", json=info).status_code == 503
        assert c.get("/api/resume/profile").status_code == 404
        replies = iter(["bad JSON", json.dumps(resume), json.dumps(job), "{}", "{}"])
        monkeypatch.setattr(analyzer, "generate", lambda *args: next(replies))
        assert c.post("/api/resume/analyze", json=info).json() == resume
        assert c.get("/api/resume/profile").json() == resume
        assert (
            c.post("/api/jd/analyze", files={"file": ("job.pdf", sample_pdf())}).json()
            == job
        )
        assert (
            c.post("/api/jd/analyze", data={"text": "Needs Python"}).status_code == 502
        )
        with Session(app.state.engine) as db:
            assert db.scalars(select(JobDescription.requirements)).all() == [job]
        c.post("/auth/logout")
        c.post(
            "/auth/signup",
            json={"email": "second@example.com", "password": "other-test-123"},
        )
        assert c.get("/api/resume/profile").status_code == 404
        assert c.post("/api/resume/analyze", json=info).status_code == 404
        assert (
            c.post(
                "/api/resume/upload", files={"file": ("bad.pdf", b"wrong")}
            ).status_code
            == 415
        )
