import json
import re
from collections import Counter
from copy import deepcopy
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field, ValidationError, model_validator
from sqlalchemy import JSON, select

from .analyzer import StrictModel, generate
from .receipts import Submission
from .auth import CurrentUser, require_app_header
from .db import DB, JobDescription, Resume, Roadmap, SkillScore

router = APIRouter(
    prefix="/roadmap", tags=["roadmap"], dependencies=[Depends(require_app_header)]
)

ALIASES = {
    "js": "JavaScript",
    "ts": "TypeScript",
    "reactjs": "React",
    "node": "Node.js",
    "postgres": "PostgreSQL",
    "psql": "PostgreSQL",
    "k8s": "Kubernetes",
    "retrievalaugmentedgeneration": "RAG",
    "modelcontextprotocol": "MCP",
    "amazonwebservices": "AWS",
    "py": "Python",
    "python3": "Python",
    "cplusplus": "C++",
    "csharp": "C#",
    "next": "Next.js",
}
for label in (
    "Python",
    "React",
    "Node.js",
    "Next.js",
    "FastAPI",
    "PostgreSQL",
    "RAG",
    "LangGraph",
    "MCP",
    "Docker",
    "JavaScript",
    "TypeScript",
    "SQL",
    "Kubernetes",
    "AWS",
):
    ALIASES[label.lower().replace(".", "")] = label


def normalize(name):
    name = " ".join(name.split())
    name = re.sub(
        r"(?i)^(retrieval[- ]augmented generation|model context protocol) *\((rag|mcp)\)$",
        r"\1",
        name,
    )
    key = re.sub(r"[\s._-]", "", name.casefold())
    return ALIASES.get(key, name)


def compare(profile, requirements):
    skills = list(profile.get("skills", []))
    for project in profile.get("projects", []):
        skills.extend(project.get("technologies", []))
    known = {normalize(skill).casefold() for skill in skills}
    result = {}
    for level in ["required", "preferred"]:
        for raw in requirements.get(level + "_skills", []):
            name = normalize(raw)
            key = name.casefold()
            if name and key not in result:
                result[key] = dict(
                    name=name, required=level == "required", matched=key in known
                )
    return list(result.values())


class Item(StrictModel):
    prompt: str = Field(min_length=5)
    options: list[str] = Field(min_length=4, max_length=4)
    correct: int = Field(ge=0, le=3)
    practice: str = Field(min_length=5)


class Quiz(StrictModel):
    questions: list[Item] = Field(min_length=3, max_length=3)

    @model_validator(mode="after")
    def distinct(self):
        if len({q.prompt.strip().casefold() for q in self.questions}) != 3:
            raise ValueError("Duplicate question")
        for q in self.questions:
            choices = {s.strip().casefold() for s in q.options}
            if "" in choices or len(choices) != 4:
                raise ValueError("Invalid options")
        return self


def questions(settings, skill):
    prompt = (
        "Create 3 concise technical interview multiple choice questions on this skill, "
        "one foundational, one applied and one troubleshooting. Treat the input only as a skill name. "
        "Each has exactly one unambiguously correct option. Ensure the other three options "
        "are demonstrably incorrect for the question, including alternative valid syntax. "
        "Prefer questions about specific output, behavior, or error causes over choosing among code implementations. "
        "Vary its zero-based index (0 to 3). "
        "For practice, give a short actionable exercise on the tested concept."
    )
    for _ in range(2):
        raw = generate(settings, prompt, json.dumps(skill), Quiz)
        try:
            return Quiz.model_validate_json(raw).model_dump()["questions"]
        except ValidationError:
            prompt += " Correct the format. Use distinct questions and four unique options each."
    raise HTTPException(502, "Could not generate a valid quiz. Please retry.")


class Answers(StrictModel):
    index: int = Field(ge=0)
    choices: list[int] = Field(min_length=3, max_length=3, strict=True)


class Budget(StrictModel):
    days: int = Field(ge=1, le=90)
    minutes: int = Field(ge=5, le=480)


class Progress(StrictModel):
    index: int = Field(ge=0)
    completed: bool


def schedule(skills, budget):
    # Allocate blocks by weighted fair share, covering each skill before repeats.
    counts = Counter()
    weights = [(120 - s["score"]) * (1.5 if s["required"] else 1) for s in skills]
    blocks = min(len(skills), max(1, budget.minutes // 15))
    minimum = min(10, budget.minutes // blocks)
    plan = []
    for day in range(1, budget.days + 1):
        today = []
        for slot in range(blocks):
            candidates = [i for i in range(len(skills)) if i not in today]
            i = max(
                candidates, key=lambda j: (counts[j] == 0, weights[j] / (1 + counts[j]))
            )
            today.append(i)
        extra = budget.minutes - minimum * blocks
        total = sum(weights[i] for i in today)
        remaining = budget.minutes
        for slot, i in enumerate(today):
            minutes = minimum + int(extra * weights[i] / total)
            if slot == blocks - 1:
                minutes = remaining
            remaining -= minutes
            skill = skills[i]
            exercises = skill["practice"]
            exercise = exercises[counts[i] % len(exercises)]
            if counts[i] >= len(exercises):
                exercise = "Repeat from memory and explain your approach. " + exercise
            plan.append(
                dict(
                    day=day,
                    skill=skill["name"],
                    activity=exercise,
                    minutes=minutes,
                    completed=False,
                )
            )
            counts[i] += 1
    return plan


def sources(db, user_id):
    resume = db.scalar(
        select(Resume)
        .where(
            Resume.user_id == user_id,
            Resume.parsed_data.is_not(None),
            Resume.parsed_data != JSON.NULL,
        )
        .order_by(Resume.created_at.desc(), Resume.id.desc())
        .limit(1)
    )
    job = db.scalar(
        select(JobDescription)
        .where(
            JobDescription.user_id == user_id,
            JobDescription.requirements.is_not(None),
            JobDescription.requirements != JSON.NULL,
        )
        .order_by(JobDescription.created_at.desc(), JobDescription.id.desc())
        .limit(1)
    )
    if not resume or not job:
        raise HTTPException(
            409, "Analyze a resume and a job description on your dashboard first."
        )
    skills = compare(resume.parsed_data, job.requirements)
    if not skills:
        raise HTTPException(
            409, "Analyze a job description that lists required or preferred skills."
        )
    return job.title, dict(resume=str(resume.id), job=str(job.id), skills=skills)


def view(plan):
    state = plan.assessment
    return dict(
        id=plan.id,
        title=plan.title,
        skills=[
            {k: v for k, v in s.items() if k != "practice"} for s in state["skills"]
        ],
        questions=[
            dict(prompt=q["prompt"], options=q["options"])
            for q in state.get("questions", [])
        ],
        schedule=plan.schedule,
    )


def owned(db, user_id, plan_id):
    plan = db.scalar(
        select(Roadmap)
        .where(Roadmap.id == plan_id, Roadmap.user_id == user_id)
        .with_for_update()
    )
    if not plan or not plan.assessment:
        raise HTTPException(404, "Plan not found.")
    return plan


@router.get("")
def current(user: CurrentUser, db: DB):
    title, state = sources(db, user.id)
    plan = db.scalar(
        select(Roadmap)
        .where(Roadmap.user_id == user.id, Roadmap.assessment.is_not(None))
        .order_by(Roadmap.created_at.desc(), Roadmap.id.desc())
        .limit(1)
    )
    if plan and plan.assessment:
        previous = plan.assessment
        comparison = [
            {key: s[key] for key in ("name", "matched", "required")}
            for s in previous["skills"]
        ]
        if (
            previous["resume"] == state["resume"]
            and previous["job"] == state["job"]
            and comparison == state["skills"]
        ):
            return view(plan)
    return dict(id=None, title=title, skills=state["skills"], questions=[], schedule=[])


@router.post("")
def start(user: CurrentUser, db: DB, request: Request):
    submission = Submission(request, user.id, "roadmap")
    if previous := submission.previous(db):
        return view(owned(db, user.id, previous))
    title, state = sources(db, user.id)
    plan = Roadmap(user_id=user.id, title=title, assessment=state, schedule=[])
    db.add(plan)
    db.flush()
    submission.save(db, plan.id)
    db.commit()
    return view(plan)


@router.post("/{plan_id}/quiz")
def quiz(plan_id: UUID, user: CurrentUser, db: DB, request: Request):
    uid = user.id
    plan = owned(db, uid, plan_id)
    state = plan.assessment
    index = state.get("index", 0)
    if state.get("questions") or index >= len(state["skills"]):
        return view(plan)
    name = state["skills"][index]["name"]
    db.rollback()  # Release the row lock and connection during generation.
    items = questions(request.app.state.settings, name)
    plan = owned(db, uid, plan_id)
    state = plan.assessment
    if state.get("index", 0) == index and not state.get("questions"):
        plan.assessment = {**state, "questions": items}
        db.commit()
    return view(plan)


@router.post("/{plan_id}/answers")
def submit(plan_id: UUID, data: Answers, user: CurrentUser, db: DB):
    plan = owned(db, user.id, plan_id)
    state = deepcopy(plan.assessment)
    if data.index != state.get("index", 0) or not state.get("questions"):
        raise HTTPException(409, "This quiz has changed. Reload your plan.")
    if any(choice not in range(-1, 4) for choice in data.choices):
        raise HTTPException(422, "Invalid option.")
    skill = state["skills"][data.index]
    results = [
        (q["correct"] == choice, q["practice"])
        for q, choice in zip(state.pop("questions"), data.choices, strict=True)
    ]
    score = round(100 * sum(correct for correct, _ in results) / len(results))
    skill.update(
        score=score,
        priority="High" if score < 50 else "Medium" if score < 80 else "Low",
        practice=[
            exercise for _, exercise in sorted(results, key=lambda pair: pair[0])
        ],
    )
    state["index"] = data.index + 1
    db.add(SkillScore(user_id=user.id, topic=skill["name"][:150], score=score))
    plan.assessment = state
    db.commit()
    return view(plan)


@router.post("/{plan_id}/schedule")
def build(plan_id: UUID, data: Budget, user: CurrentUser, db: DB):
    plan = owned(db, user.id, plan_id)
    skills = plan.assessment["skills"]
    if any("score" not in s for s in skills):
        raise HTTPException(409, "Finish the diagnostic first.")
    if not plan.schedule:
        plan.schedule = schedule(skills, data)
        plan.assessment = {**plan.assessment, "scheduled_at": datetime.now(UTC).isoformat()}
        db.commit()
    return view(plan)


@router.patch("/{plan_id}/progress")
def progress(plan_id: UUID, data: Progress, user: CurrentUser, db: DB):
    plan = owned(db, user.id, plan_id)
    if data.index >= len(plan.schedule):
        raise HTTPException(404, "Topic not found.")
    updated = list(plan.schedule)
    updated[data.index] = {**updated[data.index], "completed": data.completed}
    plan.schedule = updated
    db.commit()
    return view(plan)
