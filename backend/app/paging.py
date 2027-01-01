"""Bound list queries without changing existing response bodies."""

from typing import Annotated

from fastapi import Depends, Query, Response


class Page:
    def __init__(
        self, response: Response,
        limit: Annotated[int, Query(ge=1, le=100)] = 20,
        offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    ):
        self.response = response
        self.limit = limit
        self.offset = offset

    def fetch(self, db, statement, *, rows=False):
        query = statement.offset(self.offset).limit(self.limit + 1)
        values = (db.execute(query) if rows else db.scalars(query)).all()
        if len(values) > self.limit:
            # When a page contains multiple lists, advance until both are done.
            self.response.headers["X-Next-Offset"] = str(self.offset + self.limit)
        return values[:self.limit]


Pagination = Annotated[Page, Depends()]
