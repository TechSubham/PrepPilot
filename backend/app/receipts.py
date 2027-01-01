"""Store a resource reference in the same transaction as its creation."""

import hashlib
from uuid import UUID

from fastapi import HTTPException, Request
from sqlalchemy.exc import IntegrityError

from .db import Receipt


class Submission:
    def __init__(self, request: Request, uid: UUID, operation: str, payload=None):
        self.key = request.headers.get("Idempotency-Key")
        self.identity = (uid, operation, self.key)
        if self.key is not None:
            if not (1 <= len(self.key) <= 128 and self.key.isascii()
                    and self.key.isprintable() and not self.key.isspace()):
                raise HTTPException(422, "Invalid Idempotency-Key.")
            body = payload.model_dump_json() if payload else ""
            self.digest = hashlib.sha256(body.encode()).hexdigest()

    def previous(self, db):
        if self.key is None:
            return None
        saved = db.get(Receipt, self.identity)
        if saved is None:
            return None
        if saved.digest != self.digest:
            raise HTTPException(409, "This key was already used with different input.")
        return saved.resource_id

    def save(self, db, resource_id):
        if self.key is None:
            return
        uid, operation, key = self.identity
        db.add(Receipt(user_id=uid, operation=operation, key=key,
                       digest=self.digest, resource_id=resource_id))
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            if self.previous(db):
                raise HTTPException(409, "Concurrent submission. Retry with the same key.") from None
            raise
