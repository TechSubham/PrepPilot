"""Personal progress from finalized topic scores and saved assessment feedback."""

import json
import re
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request as URLRequest, build_opener

from datetime import UTC, datetime
from itertools import groupby
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import select

from .analyzer import StrictModel
from .paging import Pagination
from .auth import CurrentUser, require_app_header
from .db import DB, Answer, Evaluation, Interview, Question, Roadmap, SkillScore
from .interview import GUARD, WEAK_TOPIC, ask_model
from .roadmap import normalize

router = APIRouter(
    prefix="/progress", tags=["progress"], dependencies=[Depends(require_app_header)]
)


def utc(value):
    # SQLite drops timezone information on read.
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


def scores(db, uid):
    rows = db.execute(
        select(SkillScore.created_at, SkillScore.topic, SkillScore.score)
        .where(SkillScore.user_id == uid)
        .order_by(SkillScore.created_at, SkillScore.id)
    )
    topics, trend = {}, []
    total = 0
    # One completed interview can update multiple topics in a single transaction.
    for timestamp, group in groupby(rows, lambda row: row.created_at):
        at = utc(timestamp)
        for row in group:
            name = normalize(row.topic)
            if not name:
                continue
            skill = topics.setdefault(name.casefold(), dict(topic=name, trend=[]))
            value = int(row.score + 0.5)
            old = skill.get("current")
            total += value - (old or 0)
            skill.update(current=value, previous=old, weak=value < WEAK_TOPIC)
            skill["trend"].append(dict(at=at, score=value))
        if topics:
            trend.append(dict(at=at, score=int(total / len(topics) + 0.5)))
    return sorted(topics.values(), key=lambda s: (s["current"], s["topic"])), trend


def today_plan(plan, now):
    if not plan or not plan.schedule:
        return None
    saved = (plan.assessment or {}).get("scheduled_at")
    start = datetime.fromisoformat(saved) if saved else utc(plan.created_at)
    day = (now.date() - start.astimezone(now.tzinfo).date()).days + 1
    return dict(
        id=plan.id,
        day=day,
        days=plan.schedule[-1]["day"],
        tasks=[
            {**task, "index": index}
            for index, task in enumerate(plan.schedule)
            if task["day"] == day
        ],
    )


@router.get("")
def overview(user: CurrentUser, db: DB, page: Pagination, timezone: str = "UTC"):
    try:
        now = datetime.now(ZoneInfo(timezone))
    except (ValueError, ZoneInfoNotFoundError):
        raise HTTPException(422, "Unknown time zone.") from None
    skills, trend = scores(db, user.id)
    plan = db.scalar(
        select(Roadmap)
        .where(Roadmap.user_id == user.id, Roadmap.assessment.is_not(None))
        .order_by(Roadmap.created_at.desc(), Roadmap.id.desc())
        .limit(1)
    )
    # Do not fetch interview setup, which may contain repository excerpts.
    history = page.fetch(
        db,
        select(Interview.id, Interview.title, Interview.created_at,
               Interview.report["overall"].as_integer().label("overall"))
        .where(Interview.user_id == user.id, Interview.setup.is_not(None))
        .order_by(Interview.created_at.desc(), Interview.id.desc()),
        rows=True,
    )
    return dict(
        overall=trend[-1]["score"] if trend else None,
        skills=skills,
        trend=trend,
        today=today_plan(plan, now),
        history=[
            dict(id=row.id, title=row.title, at=utc(row.created_at),
                 score=row.overall)
            for row in history
        ],
    )


class RevisionRequest(StrictModel):
    topic: str = Field(min_length=1, max_length=150)


class Notes(StrictModel):
    takeaway: str = Field(min_length=5, max_length=600)
    review: list[str] = Field(min_length=1, max_length=4)
    exercise: str = Field(min_length=5, max_length=500)


def evidence(db, uid, topic):
    rows = db.execute(
        select(Question.topic, Question.prompt, Evaluation.details)
        .select_from(Interview)
        .join(Question).join(Answer).join(Evaluation)
        .where(Interview.user_id == uid, Interview.ended_at.is_not(None))
        .order_by(Interview.ended_at.desc(), Question.position.desc())
        .limit(100)
    )
    for row in rows:
        if row.topic and normalize(row.topic).casefold() == topic and row.details:
            grade = row.details
            return dict(
                feedback=grade["feedback"],
                missing=grade["missing"],
                example=grade["ideal_answer"],
                question=row.prompt,
            )
    plans = db.scalars(
        select(Roadmap.assessment)
        .where(Roadmap.user_id == uid, Roadmap.assessment.is_not(None))
        .order_by(Roadmap.created_at.desc()).limit(5)
    )
    for plan in plans:
        for skill in plan["skills"]:
            if normalize(skill["name"]).casefold() == topic and skill.get("practice"):
                return dict(practice=skill["practice"][:3])
    return {}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def recommended_reels(settings, topic):
    """Only send the topic, never interview data or feedback, to optional search."""
    key = settings.brave_search_api_key
    if not key:
        return []
    subject = re.sub(r"[^\w +#.-]", " ", topic)
    query = urlencode({
        "q": f"site:instagram.com/reel/ {subject} programming explained",
        "count": 10,
        "safesearch": "strict",
        "text_decorations": "false",
    })
    req = URLRequest(
        "https://api.search.brave.com/res/v1/web/search?" + query,
        headers={"Accept": "application/json", "X-Subscription-Token": key.get_secret_value()},
    )
    try:
        with build_opener(NoRedirect).open(req, timeout=4) as response:
            results = json.loads(response.read(1_000_000))["web"]["results"]
        reels = {}
        for item in results:
            match = re.fullmatch(
                r"https://(?:www\.)?instagram\.com/reel/([A-Za-z0-9_-]{5,32})/?(?:\?.*)?",
                item["url"],
            )
            if match and isinstance(item.get("title"), str) and item["title"].strip():
                url = f"https://www.instagram.com/reel/{match[1]}/"
                reels[url] = item["title"][:120]
                if len(reels) == 3:
                    break
        return [dict(url=url, title=title) for url, title in reels.items()]
    except (OSError, KeyError, ValueError, TypeError):
        return []


@router.post("/revision")
def revision(data: RevisionRequest, request: Request, user: CurrentUser, db: DB):
    key = normalize(data.topic).casefold()
    skills, _ = scores(db, user.id)
    skill = next((s for s in skills if s["topic"].casefold() == key), None)
    if not skill:
        raise HTTPException(404, "Complete an assessment on this topic first.")
    context = evidence(db, user.id, key)
    db.rollback()
    topic = skill["topic"]
    score = skill["current"]
    settings = request.app.state.settings
    reels = recommended_reels(settings, topic)
    if settings.groq_api_key:
        try:
            notes = ask_model(
                settings,
                "Write short revision notes for this student in plain language. "
                "Explain one key concept in takeaway. Give 2-4 concrete review points "
                "addressing missed ideas with a worked example. End with one new "
                "self-test exercise. Adapt difficulty to the current score and trend. "
                "Do not invent prior mistakes or quote secrets. " + GUARD,
                dict(topic=topic, current=score, previous=skill["previous"], **context),
                Notes,
            )
            return dict(**notes, generated=True, reels=reels)
        except HTTPException:
            pass  # Saved feedback is still useful during a provider outage.

    practice = context.get("practice", [])
    review = list(context.get("missing", [])) + practice[1:]
    if context.get("example"):
        review.append(context["example"])
    return dict(
        generated=False,
        reels=reels,
        takeaway=context.get("feedback") or f"Your latest score in {topic} was {score}%.",
        review=review or [f"Explain {topic} in your own words and give a practical example."],
        exercise=context.get("question") or (practice[0] if practice else
                 f"Describe a failure case in {topic} and how you would handle it."),
    )
