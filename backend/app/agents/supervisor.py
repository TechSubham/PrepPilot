"""Supervisor agent: routes a chat request to one specialist agent."""

import json
import operator
from datetime import UTC, datetime
from typing import Annotated, Literal, TypedDict
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import interview as iv
from .. import study
from ..paging import Pagination
from ..auth import CurrentUser, require_app_header
from ..db import (
    DB,
    AgentThread,
    Document,
    scope_study,
    Interview,
    Resume,
    Roadmap,
    SkillScore,
)
from .runtime import lease, refresh


class Route(iv.StrictModel):
    agent: Literal["resume", "interview", "learning", "roadmap", "clarify"]


class Text(iv.StrictModel):
    answer: str = Field(min_length=1, max_length=3000)


class ChatState(TypedDict, total=False):
    user_id: str
    messages: Annotated[list[dict], operator.add]
    agent: str


def reply(agent, content, links=()):
    return {
        "messages": [
            {
                "role": "assistant",
                "agent": agent,
                "content": content,
                "links": list(links),
            }
        ]
    }


def history(state):
    return [
        {"role": m["role"], "content": m["content"][:800]}
        for m in state["messages"][-6:]
    ]


class Supervisor:
    def __init__(self, engine, settings, checkpoints):
        self.engine = engine
        self.settings = settings
        self.checkpoints = checkpoints
        self._graph = None

    def _beat(self, config):
        ids = config["configurable"]
        refresh(self.engine, AgentThread, ids["row"], ids["token"])

    def _say(self, instruction, data):
        return iv.ask_model(
            self.settings, instruction + " Use plain text. " + iv.GUARD, data, Text
        )["answer"]

    def supervisor(self, state, config):
        self._beat(config)
        route = iv.ask_model(
            self.settings,
            "Route the latest message. resume: questions about the student's resume. "
            "interview: start, resume or practise a mock interview. learning: "
            "explain something from their uploaded study material or a CS concept. "
            "roadmap: what to study next, weak areas, progress. clarify: anything "
            "else or unclear. " + iv.GUARD,
            {"conversation": history(state)},
            Route,
        )
        return {"agent": route["agent"]}

    def resume(self, state, config):
        self._beat(config)
        with Session(self.engine) as db:
            row = iv.latest(db, Resume, Resume.parsed_data, UUID(state["user_id"]))
        if not row:
            return reply(
                "resume",
                "Upload and analyze your resume first.",
                [{"label": "Open the analyzer", "href": "/dashboard"}],
            )
        return reply(
            "resume",
            self._say(
                "You are a resume coach. Answer from the supplied resume facts only "
                "and do not invent experience.",
                {"resume": row.parsed_data, "conversation": history(state)},
            ),
        )

    def interview(self, state, config):
        self._beat(config)
        with Session(self.engine) as db:
            row = db.scalar(
                select(Interview)
                .where(
                    Interview.user_id == UUID(state["user_id"]),
                    Interview.setup.is_not(None),
                    Interview.ended_at.is_(None),
                )
                .order_by(Interview.created_at.desc())
                .limit(1)
            )
        links = [{"label": "Set up a new interview", "href": "/interview"}]
        if not row:
            return reply("interview", "Choose a type, role and difficulty.", links)
        links.insert(
            0, {"label": "Resume interview", "href": f"/interview?id={row.id}"}
        )
        return reply("interview", f"You have an unfinished {row.title}.", links)

    def learning(self, state, config):
        self._beat(config)
        uid = UUID(state["user_id"])
        question = state["messages"][-1]["content"][:1200]
        link = [{"label": "Open study assistant", "href": "/study"}]
        with Session(self.engine) as db:
            scope_study(db, uid)
            has_docs = db.scalar(
                select(Document.id)
                .where(Document.user_id == uid, Document.digest.is_not(None))
                .limit(1)
            )
        if not has_docs:
            return reply("learning", "Add a study PDF so I can cite it.", link)
        vector = study.embed(self.settings, [question], query=True)[0]
        with Session(self.engine) as db:
            scope_study(db, uid)
            passages = study.retrieve(db, uid, None, question, vector)
        claims = study.grounded(self.settings, question, history(state), passages)
        text = "\n\n".join(
            f"{c['answer']} ({c['file_name']}, page {c['page']})" for c in claims
        )
        return reply(
            "learning", text or "Your study material doesn't cover that.", link
        )

    def roadmap(self, state, config):
        self._beat(config)
        uid = UUID(state["user_id"])
        with Session(self.engine) as db:
            scores = {}
            for row in db.scalars(
                select(SkillScore)
                .where(SkillScore.user_id == uid)
                .order_by(SkillScore.created_at.desc())
                .limit(100)
            ):
                scores.setdefault(row.topic, row.score)  # newest per topic
            plan = db.scalar(
                select(Roadmap)
                .where(Roadmap.user_id == uid, Roadmap.assessment.is_not(None))
                .order_by(Roadmap.created_at.desc())
                .limit(1)
            )
            pending = [t for t in (plan.schedule if plan else []) if not t["completed"]]
        link = [{"label": "Open roadmap", "href": "/roadmap"}]
        if not scores and not pending:
            return reply(
                "roadmap", "Take a diagnostic or a mock interview first.", link
            )
        weakest = sorted(scores.items(), key=lambda item: item[1])[:8]
        return reply(
            "roadmap",
            self._say(
                "You are a study planner. Recommend what to do next, weakest topics "
                "first, using only this performance data.",
                {
                    "scores_out_of_100": weakest,
                    "unfinished_plan": pending[:8],
                    "conversation": history(state),
                },
            ),
            link,
        )

    def clarify(self, state):
        return reply(
            "supervisor",
            "I can help with your resume, a mock interview, study material or what "
            "to study next. Which one do you want?",
        )

    @property
    def graph(self):
        if self._graph is None:
            g = StateGraph(ChatState)
            g.add_node("supervisor", self.supervisor)
            names = ["resume", "interview", "learning", "roadmap", "clarify"]
            for name in names:
                g.add_node(name, getattr(self, name))
                g.add_edge(name, END)
            g.add_edge(START, "supervisor")
            g.add_conditional_edges("supervisor", lambda s: s["agent"], names)
            self._graph = g.compile(checkpointer=self.checkpoints.get())
        return self._graph

    def config(self, thread_id, token=""):
        return {
            "configurable": {
                "thread_id": f"chat:{thread_id}",
                "row": str(thread_id),
                "token": token,
            }
        }

    def view(self, thread, error=None):
        snap = self.graph.get_state(self.config(thread.id))
        return {
            "id": thread.id,
            "title": thread.title,
            "messages": snap.values.get("messages", []),
            "pending": bool(snap.next),
            "error": error,
        }

    def run(self, thread, message=None):
        """Send a message, or with none, retry the step that failed."""
        error = None
        with lease(self.engine, AgentThread, thread.id) as token:
            config = self.config(thread.id, token)
            payload = None
            if message:
                payload = {
                    "user_id": str(thread.user_id),
                    "messages": [{"role": "user", "content": message}],
                }
            elif not self.graph.get_state(config).next:
                return self.view(thread)
            try:
                self.graph.invoke(payload, config, durability="sync")
            except HTTPException as exc:
                error = exc.detail  # The message is saved and can be retried.
        return self.view(thread, error)


router = APIRouter(
    prefix="/assistant",
    tags=["assistant"],
    dependencies=[Depends(require_app_header)],
)


class Message(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    message: str = Field(min_length=1, max_length=2000, pattern=r"^[^\x00]+$")
    thread_id: UUID | None = None


def owned_thread(db, user_id, thread_id) -> AgentThread:
    row = db.scalar(
        select(AgentThread).where(
            AgentThread.id == thread_id, AgentThread.user_id == user_id
        )
    )
    if row is None:
        raise HTTPException(404, "Conversation not found.")
    return row


@router.get("")
def threads(user: CurrentUser, db: DB, page: Pagination):
    rows = page.fetch(db, select(AgentThread.id, AgentThread.title)
                      .where(AgentThread.user_id == user.id)
                      .order_by(AgentThread.created_at.desc(), AgentThread.id.desc()), rows=True)
    return [{"id": row.id, "title": row.title} for row in rows]


@router.post("")
def send(data: Message, request: Request, user: CurrentUser, db: DB):
    if data.thread_id:
        thread = owned_thread(db, user.id, data.thread_id)
    else:
        thread = AgentThread(
            user_id=user.id, title=data.message[:100], created_at=datetime.now(UTC)
        )
        db.add(thread)
    db.commit()
    return request.app.state.supervisor.run(thread, data.message)


@router.get("/{thread_id}")
def conversation(thread_id: UUID, request: Request, user: CurrentUser, db: DB):
    thread = owned_thread(db, user.id, thread_id)
    db.commit()
    return request.app.state.supervisor.view(thread)


@router.post("/{thread_id}/retry")
def retry(thread_id: UUID, request: Request, user: CurrentUser, db: DB):
    thread = owned_thread(db, user.id, thread_id)
    db.commit()
    return request.app.state.supervisor.run(thread)
