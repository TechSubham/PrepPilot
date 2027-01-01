from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from .paging import Pagination
from .receipts import Submission
from .auth import CurrentUser, require_app_header
from .db import DB, Task

router = APIRouter(
    prefix="/tasks", tags=["tasks"], dependencies=[Depends(require_app_header)]
)


class TaskCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    title: str = Field(min_length=1, max_length=160)


class TaskUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    completed: bool


class TaskView(BaseModel):
    id: UUID
    title: str
    completed: bool


@router.get("", response_model=list[TaskView])
def list_tasks(user: CurrentUser, db: DB, page: Pagination):
    return page.fetch(db, select(Task).where(Task.user_id == user.id)
                      .order_by(Task.created_at.desc(), Task.id.desc()))


@router.post("", response_model=TaskView, status_code=201)
def add_task(data: TaskCreate, user: CurrentUser, db: DB, request: Request):
    submission = Submission(request, user.id, "task", data)
    if task_id := submission.previous(db):
        return owned_task(task_id, user, db)
    task = Task(user_id=user.id, title=data.title, created_at=datetime.now(UTC))
    db.add(task)
    db.flush()
    submission.save(db, task.id)
    db.commit()
    return task


def owned_task(task_id: UUID, user: CurrentUser, db: DB) -> Task:
    task = db.scalar(select(Task).where(Task.id == task_id, Task.user_id == user.id))
    if task is None:
        raise HTTPException(404, "Task not found.")
    return task


@router.patch("/{task_id}", response_model=TaskView)
def update_task(data: TaskUpdate, db: DB, task: Task = Depends(owned_task)):
    task.completed = data.completed
    db.commit()
    return task


@router.delete("/{task_id}", status_code=204)
def delete_task(db: DB, task: Task = Depends(owned_task)):
    db.delete(task)
    db.commit()
