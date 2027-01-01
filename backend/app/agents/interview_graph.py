"""Interview Agent -> Evaluation Agent -> Performance DB -> Next Action.

The app tables are the source of truth for questions, answers and scores. The
checkpoint holds where the workflow stopped, plus work not yet written (the
submitted answer and its grade). `locate` can rebuild the position from the
tables, so interviews without a checkpoint still resume.
"""

from typing import TypedDict
from uuid import UUID

from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from sqlalchemy.orm import Session

from .. import interview as iv
from ..db import Answer, Evaluation, Interview
from .runtime import db_retry, lease, llm_retry, refresh


class InterviewState(TypedDict, total=False):
    interview_id: str
    user_id: str
    reply: dict | None  # {question_id, answer, skip}
    command: str | None  # "finish" ends the interview early
    question_id: str  # the question we are paused on
    grade: dict | None
    action: str


class InterviewGraph:
    def __init__(self, engine, settings, checkpoints):
        self.engine = engine
        self.settings = settings
        self.checkpoints = checkpoints
        self._graph = None

    # ---------- nodes ----------

    def _load(self, state, config):
        iid = UUID(state["interview_id"])
        refresh(
            self.engine,
            Interview,
            state["interview_id"],
            config["configurable"]["token"],
        )
        with Session(self.engine) as db:
            row = iv.owned(db, UUID(state["user_id"]), iid)
            return row.setup, iv.load_turns(db, iid), row.ended_at is not None

    def locate(self, state, config):
        _, turns, ended = self._load(state, config)
        current = turns[-1]
        reply = state.get("reply")
        if ended:
            action = "done"
        elif state.get("command") == "finish":
            action = "report"
        elif current["answer"] is not None:
            action = "next_action"
        elif reply and reply["question_id"] == str(current["id"]):
            action = "evaluate"
        else:
            action = "wait_answer"
        return {"action": action, "question_id": str(current["id"]), "grade": None}

    def wait_answer(self, state):
        # Pause point. The run stops here until a student answers.
        reply = interrupt({"question_id": state["question_id"]})
        return {"reply": reply}

    def evaluate(self, state, config):
        setup, turns, _ = self._load(state, config)
        reply = state["reply"]
        if reply["skip"]:
            return {"grade": iv.SKIPPED}
        current = turns[-1]
        return {
            "grade": iv.grade_answer(self.settings, setup, current, reply["answer"])
        }

    def record(self, state):
        reply, grade = state["reply"], state["grade"]
        qid = UUID(reply["question_id"])
        with Session(self.engine) as db:
            iv.owned(db, UUID(state["user_id"]), UUID(state["interview_id"]), True)
            turns = iv.load_turns(db, UUID(state["interview_id"]))
            current = turns[-1]
            if current["id"] == qid and current["answer"] is None:
                answer = Answer(
                    question_id=qid, response="" if reply["skip"] else reply["answer"]
                )
                db.add(answer)
                db.flush()
                db.add(
                    Evaluation(
                        answer_id=answer.id,
                        feedback=grade["feedback"],
                        score=iv.weighted(grade),
                        details=grade,
                        model=None if reply["skip"] else self.settings.groq_model,
                    )
                )
                db.commit()
        return {"reply": None, "grade": None}

    def next_action(self, state, config):
        setup, turns, _ = self._load(state, config)
        done = len(turns) >= setup["questions"]
        return {"action": "report" if done else "interview_agent"}

    def interview_agent(self, state, config):
        setup, turns, _ = self._load(state, config)
        iid, uid = UUID(state["interview_id"]), UUID(state["user_id"])
        current = turns[-1]
        if current["answer"] is None:  # Already generated before a crash.
            return {"question_id": str(current["id"])}
        run = 0
        for turn in reversed(turns):
            if iv.words(turn["topic"]) != iv.words(current["topic"]):
                break
            run += 1
        strategy, level = iv.next_step(current["score"], current["difficulty"], run)
        with Session(self.engine) as db:
            earlier = iv.earlier_questions(db, uid, exclude=iid)
        item = iv.make_question(self.settings, setup, strategy, level, turns, earlier)
        with Session(self.engine) as db:
            iv.owned(db, uid, iid, True)
            latest = iv.load_turns(db, iid)[-1]
            if latest["id"] == current["id"]:
                row = iv.new_question(iid, len(turns), level, strategy, item)
                db.add(row)
                db.commit()
                return {"question_id": str(row.id)}
        return {"question_id": str(latest["id"])}

    def report(self, state, config):
        setup, turns, ended = self._load(state, config)
        if ended:
            return {}
        result = iv.build_report(self.settings, setup, turns)
        with Session(self.engine) as db:
            row = iv.owned(
                db, UUID(state["user_id"]), UUID(state["interview_id"]), True
            )
            if row.ended_at is None:
                iv.finalize(db, row, result)
                db.commit()
        return {}

    # ---------- wiring ----------

    @property
    def graph(self):
        if self._graph is None:
            g = StateGraph(InterviewState)
            g.add_node("locate", self.locate, retry_policy=db_retry())
            g.add_node("wait_answer", self.wait_answer)
            g.add_node("evaluate", self.evaluate, retry_policy=llm_retry())
            g.add_node("record", self.record, retry_policy=db_retry())
            g.add_node("next_action", self.next_action, retry_policy=db_retry())
            g.add_node(
                "interview_agent", self.interview_agent, retry_policy=llm_retry()
            )
            g.add_node("report", self.report, retry_policy=llm_retry())
            g.add_edge(START, "locate")
            g.add_conditional_edges(
                "locate",
                lambda s: s["action"],
                {
                    "done": END,
                    "report": "report",
                    "next_action": "next_action",
                    "evaluate": "evaluate",
                    "wait_answer": "wait_answer",
                },
            )
            g.add_edge("wait_answer", "evaluate")
            g.add_edge("evaluate", "record")
            g.add_edge("record", "next_action")
            g.add_conditional_edges(
                "next_action",
                lambda s: s["action"],
                ["interview_agent", "report"],
            )
            g.add_edge("interview_agent", "wait_answer")
            g.add_edge("report", END)
            self._graph = g.compile(checkpointer=self.checkpoints.get())
        return self._graph

    def config(self, interview_id, token=""):
        return {
            "configurable": {"thread_id": f"interview:{interview_id}", "token": token}
        }

    def draft(self, interview_id, question_id) -> str | None:
        """An answer submitted but not yet scored, kept by the checkpoint."""
        snap = self.graph.get_state(self.config(interview_id))
        reply = snap.values.get("reply")
        if "evaluate" in snap.next and reply and not reply["skip"]:
            if reply["question_id"] == str(question_id):
                return reply["answer"]
        return None

    def run(self, user_id, interview_id, reply=None, command=None, check=None):
        """Start, answer, finish or resume an interview's workflow."""
        with lease(self.engine, Interview, interview_id) as token:
            if check:
                check()  # Re-validate now that no one else can change the thread.
            config = self.config(interview_id, token)
            snap = self.graph.get_state(config)
            paused_on = snap.values.get("question_id")
            if reply and snap.interrupts and paused_on == reply["question_id"]:
                payload = Command(resume=reply)
            elif not reply and not command and snap.next and not snap.interrupts:
                payload = None  # Retry from the node that failed.
            else:
                payload = {
                    "interview_id": str(interview_id),
                    "user_id": str(user_id),
                    "reply": reply,
                    "command": command,
                }
            # "sync" saves each step before the next one starts.
            self.graph.invoke(payload, config, durability="sync")
