"""One private self-practice slot per student, stored in UTC."""
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import delete, update
from sqlalchemy.exc import IntegrityError

from .auth import CurrentUser, require_app_header
from .db import DB, PracticeSlot

router = APIRouter(prefix="/practice", dependencies=[Depends(require_app_header)])


class Change(BaseModel, extra="forbid"):
    starts_at: AwareDatetime | None
    previous: AwareDatetime | None


@router.get("")
def read_slot(user: CurrentUser, db: DB):
    slot = db.get(PracticeSlot, user.id)
    # SQLite drops tzinfo on read. All writes are normalized to UTC.
    at = slot.starts_at if slot else None
    if at is not None and at.tzinfo is None:
        at = at.replace(tzinfo=UTC)
    return {"email": user.email, "starts_at": at}


@router.patch("")
def book_slot(data: Change, user: CurrentUser, db: DB):
    start = data.starts_at.astimezone(UTC) if data.starts_at else None
    now = datetime.now(UTC)
    if start and not now < start <= now + timedelta(days=365):
        raise HTTPException(422, "Choose a future time within the next year.")
    conflict = HTTPException(409, "Your practice time changed. Check the current booking.")
    if data.previous:
        stmt = update(PracticeSlot).values(starts_at=start) if start else delete(PracticeSlot)
        affected = db.execute(stmt.where(
            PracticeSlot.user_id == user.id,
            PracticeSlot.starts_at == data.previous.astimezone(UTC),
        )).rowcount
        if affected != 1:
            raise conflict
    elif start:
        db.add(PracticeSlot(user_id=user.id, starts_at=start))
    else:
        raise HTTPException(422, "Choose a practice time.")
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise conflict from None
    return {"email": user.email, "starts_at": start}
