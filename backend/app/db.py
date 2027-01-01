from collections.abc import Iterator
from datetime import datetime
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import Depends, Request
from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    password_hash: Mapped[str]
    role: Mapped[str] = mapped_column(String(16), server_default="student")
    full_name: Mapped[str | None] = mapped_column(String(150))
    target_role: Mapped[str | None] = mapped_column(String(200))


class PracticeSlot(Base):
    __tablename__ = "practice_slots"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Receipt(Base):
    __tablename__ = "submission_receipts"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    operation: Mapped[str] = mapped_column(String(32), primary_key=True)
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))
    resource_id: Mapped[UUID]


class LoginSession(Base):
    __tablename__ = "login_sessions"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(160))
    completed: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


def get_db(request: Request) -> Iterator[Session]:
    with Session(request.app.state.engine, expire_on_commit=False) as db:
        yield db


DB = Annotated[Session, Depends(get_db)]


class Record:
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class UserRecord(Record):
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )


class Resume(UserRecord, Base):
    __tablename__ = "resumes"

    file_name: Mapped[str] = mapped_column(String(255))
    storage_key: Mapped[str | None] = mapped_column(Text)
    extracted_text: Mapped[str | None] = mapped_column(Text)
    parsed_data: Mapped[dict | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )


class JobDescription(UserRecord, Base):
    __tablename__ = "job_descriptions"

    title: Mapped[str] = mapped_column(String(200))
    company: Mapped[str | None] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    requirements: Mapped[dict | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )


class Document(UserRecord, Base):
    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint("user_id", "digest", name="uq_documents_owner_digest"),
    )

    digest: Mapped[str | None] = mapped_column(String(64))
    page_count: Mapped[int | None]

    file_name: Mapped[str] = mapped_column(String(255))
    storage_key: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str | None] = mapped_column(String(150))


class DocumentChunk(Record, Base):
    __tablename__ = "document_chunks"
    __table_args__ = (
        UniqueConstraint("document_id", "chunk_index", name="uq_document_chunk_index"),
        CheckConstraint("chunk_index >= 0", name="ck_chunk_index"),
    )

    document_id: Mapped[UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE")
    )
    page_number: Mapped[int | None]
    chunk_index: Mapped[int]
    content: Mapped[str] = mapped_column(Text)
    embedding_model: Mapped[str | None] = mapped_column(String(150))
    # Support different model dimensions. Only compare vectors from the same model.
    embedding: Mapped[list[float] | None] = mapped_column(
        Vector().with_variant(JSON(), "sqlite")
    )


class Leased:
    """Marks a row whose workflow is being run by one request."""

    lock_token: Mapped[str | None] = mapped_column(String(36))
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Interview(Leased, UserRecord, Base):
    __tablename__ = "interviews"
    __table_args__ = (
        CheckConstraint(
            "ended_at IS NULL OR ended_at >= started_at", name="ck_interview_times"
        ),
    )

    title: Mapped[str] = mapped_column(String(200))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    setup: Mapped[dict | None] = mapped_column(
        JSON(none_as_null=True).with_variant(JSONB(none_as_null=True), "postgresql")
    )
    report: Mapped[dict | None] = mapped_column(
        JSON(none_as_null=True).with_variant(JSONB(none_as_null=True), "postgresql")
    )


class Question(Record, Base):
    __tablename__ = "questions"
    __table_args__ = (
        UniqueConstraint(
            "interview_id", "position", name="uq_interview_question_position"
        ),
        CheckConstraint("position >= 0", name="ck_question_position"),
    )

    interview_id: Mapped[UUID] = mapped_column(
        ForeignKey("interviews.id", ondelete="CASCADE")
    )
    position: Mapped[int]
    prompt: Mapped[str] = mapped_column(Text)
    topic: Mapped[str | None] = mapped_column(String(150))
    difficulty: Mapped[str | None] = mapped_column(String(10))
    strategy: Mapped[str | None] = mapped_column(String(20))
    expected_points: Mapped[list[str] | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )


class Answer(Record, Base):
    __tablename__ = "answers"

    question_id: Mapped[UUID] = mapped_column(
        ForeignKey("questions.id", ondelete="CASCADE"), unique=True, index=True
    )
    response: Mapped[str] = mapped_column(Text)


class Evaluation(Record, Base):
    __tablename__ = "evaluations"
    __table_args__ = (
        CheckConstraint("score BETWEEN 0 AND 100", name="ck_evaluation_score"),
    )

    answer_id: Mapped[UUID] = mapped_column(
        ForeignKey("answers.id", ondelete="CASCADE"), index=True
    )
    feedback: Mapped[str] = mapped_column(Text)
    score: Mapped[float]
    model: Mapped[str | None] = mapped_column(String(150))
    details: Mapped[dict | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )


class SkillScore(UserRecord, Base):
    __tablename__ = "skill_scores"
    __table_args__ = (
        CheckConstraint("score BETWEEN 0 AND 100", name="ck_skill_score"),
    )

    topic: Mapped[str] = mapped_column(String(150))
    score: Mapped[float]


class Roadmap(UserRecord, Base):
    __tablename__ = "roadmaps"

    title: Mapped[str] = mapped_column(String(200))
    schedule: Mapped[list[dict]] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )
    assessment: Mapped[dict | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )


class StudyChat(UserRecord, Base):
    __tablename__ = "study_chats"

    title: Mapped[str] = mapped_column(String(100))
    document_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE")
    )


class StudyTurn(Record, Base):
    __tablename__ = "study_turns"

    chat_id: Mapped[UUID] = mapped_column(
        ForeignKey("study_chats.id", ondelete="CASCADE"), index=True
    )
    question: Mapped[str] = mapped_column(Text)
    # Each claim carries a verified quote and its source metadata.
    claims: Mapped[list[dict]] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql")
    )


class AgentThread(Leased, UserRecord, Base):
    """Owner of a supervisor conversation. Messages live in its checkpoint."""

    __tablename__ = "agent_threads"

    title: Mapped[str] = mapped_column(String(100))


# Keep indexes in step with the paginated queries and Alembic metadata.
for model in (Task, Document, StudyChat, AgentThread, Interview, SkillScore):
    Index(f"ix_{model.__tablename__}_page", model.user_id, model.created_at, model.id)
Index("ix_study_turns_page", StudyTurn.chat_id, StudyTurn.created_at, StudyTurn.id)


def scope_study(db: Session, uid: UUID) -> None:
    """Keep the authenticated user local to each transaction, including after rollback."""
    from sqlalchemy import event, text

    if db.get_bind().dialect.name != "postgresql":
        return

    def set_user(session, transaction, connection):
        connection.execute(
            text("SELECT set_config('preppilot.user_id', :uid, true)"), {"uid": str(uid)}
        )

    if db.in_transaction():
        set_user(db, None, db.connection())
    event.listen(db, "after_begin", set_user)
