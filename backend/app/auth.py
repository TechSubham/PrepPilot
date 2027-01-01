from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.low_level import Type
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, SecretStr
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from .db import DB, LoginSession, User, scope_study
from .operations import limit, limit_auth

COOKIE = "preppilot_session"
TTL = timedelta(hours=1)
hasher = PasswordHasher(type=Type.ID)
dummy_hash = hasher.hash("unused login comparison")


class Credentials(BaseModel, extra="forbid"):
    email: EmailStr
    password: SecretStr = Field(min_length=12, max_length=128)


class Profile(BaseModel):
    id: UUID
    email: str


def require_app_header(x_preppilot: Annotated[Literal["1"], Header()]):
    """Require a CORS preflight for cross-origin cookie requests."""


router = APIRouter(
    prefix="/auth", tags=["auth"], dependencies=[Depends(require_app_header)]
)


def start_session(user: User, request: Request, response: Response, db: DB):
    settings = request.app.state.settings
    now = datetime.now(UTC)
    expires = now + TTL
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == user.id, LoginSession.expires_at <= now
        )
    )
    session = LoginSession(user_id=user.id, expires_at=expires)
    db.add(session)
    db.flush()
    token = jwt.encode(
        {
            "sub": str(user.id),
            "jti": str(session.id),
            "iat": now,
            "exp": expires,
            "iss": "preppilot-api",
            "aud": "preppilot-web",
        },
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(TTL.total_seconds()),
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
    )
    return user


@router.post("/signup", response_model=Profile, status_code=201)
def signup(data: Credentials, request: Request, response: Response, db: DB):
    limit_auth(request, data.email)
    user = User(
        email=data.email.lower(),
        password_hash=hasher.hash(data.password.get_secret_value()),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already registered.") from None
    return start_session(user, request, response, db)


@router.post("/login", response_model=Profile)
def login(data: Credentials, request: Request, response: Response, db: DB):
    limit_auth(request, data.email)
    user = db.scalar(select(User).where(User.email == data.email.lower()))
    try:
        hasher.verify(
            user.password_hash if user else dummy_hash, data.password.get_secret_value()
        )
    except VerifyMismatchError:
        raise HTTPException(401, "Incorrect email or password.") from None
    if user is None:
        raise HTTPException(401, "Incorrect email or password.")
    return start_session(user, request, response, db)


def current_user(request: Request, db: DB) -> User:
    denied = HTTPException(401, "Please sign in again.")
    try:
        claims = jwt.decode(
            request.cookies.get(COOKIE, ""),
            request.app.state.settings.jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            issuer="preppilot-api",
            audience="preppilot-web",
            options={"require": ["exp", "iat", "sub", "jti"]},
        )
        user_id, session_id = UUID(claims["sub"]), UUID(claims["jti"])
    except (jwt.InvalidTokenError, ValueError):
        raise denied from None
    user = db.scalar(
        select(User)
        .join(LoginSession)
        .where(
            User.id == user_id,
            LoginSession.id == session_id,
            LoginSession.expires_at > datetime.now(UTC),
        )
    )
    if not user:
        raise denied
    limit(request, user.id)
    scope_study(db, user.id)
    request.state.session_id = session_id
    return user


CurrentUser = Annotated[User, Depends(current_user)]


@router.get("/me", response_model=Profile)
def me(user: CurrentUser):
    return user


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, user: CurrentUser, db: DB):
    db.execute(
        delete(LoginSession).where(
            LoginSession.id == request.state.session_id, LoginSession.user_id == user.id
        )
    )
    db.commit()
    response.delete_cookie(
        COOKIE,
        httponly=True,
        secure=request.app.state.settings.cookie_secure,
        samesite="strict",
    )


def require_admin(user: CurrentUser):
    # Always use the database role so revocation also affects existing sessions.
    if user.role != "admin":
        raise HTTPException(403, "Administrator access required.")
    return user
