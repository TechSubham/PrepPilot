from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import (
    Answer,
    Base,
    Document,
    DocumentChunk,
    Evaluation,
    Interview,
    Question,
    SkillScore,
    User,
)


def test_preparation_migration(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path}/migration.db"
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    engine = create_engine(url)
    command.upgrade(config, "dc5bc90ef20c")
    uid = uuid4()
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO users (id,email,password_hash) VALUES (?, ?, ?)",
            (uid.hex, "existing@example.com", "test"),
        )
    command.upgrade(config, "head")
    assert set(inspect(engine).get_table_names()) == set(Base.metadata.tables) | {
        "alembic_version"
    }
    with Session(engine) as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
        assert db.get(User, uid).email == "existing@example.com"
        interview = Interview(user_id=uid, title="Backend")
        doc = Document(user_id=uid, file_name="SQL.pdf", storage_key="test/SQL.pdf")
        db.add_all([interview, doc])
        db.flush()
        question = Question(
            interview_id=interview.id, position=0, prompt="Explain joins"
        )
        db.add_all(
            [
                question,
                DocumentChunk(document_id=doc.id, chunk_index=0, content="Joins"),
            ]
        )
        db.flush()
        answer = Answer(question_id=question.id, response="Combine rows")
        db.add(answer)
        db.flush()
        db.add(Evaluation(answer_id=answer.id, feedback="Good", score=90))
        db.flush()
        for invalid in (
            SkillScore(user_id=uid, topic="SQL", score=101),
            DocumentChunk(document_id=doc.id, chunk_index=0, content="Duplicate"),
            Answer(question_id=uuid4(), response="Orphan"),
        ):
            with pytest.raises(IntegrityError), db.begin_nested():
                db.add(invalid)
                db.flush()
        db.delete(interview)
        db.delete(doc)
        db.flush()
        for model in (Question, Answer, Evaluation, DocumentChunk):
            assert db.scalar(select(model.id)) is None
    command.downgrade(config, "dc5bc90ef20c")
    assert set(inspect(engine).get_table_names()) == {
        "alembic_version",
        "users",
        "login_sessions",
        "tasks",
    }
    engine.dispose()
