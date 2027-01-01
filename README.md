# PrepPilot AI

PrepPilot uses Next.js, TypeScript, Tailwind CSS and shadcn/ui for the interface.
FastAPI handles authentication and stores each user's study tasks in Neon
PostgreSQL through SQLAlchemy and psycopg.

## Run locally

Use Node.js 22.13+ with npm, Python 3.12 and [uv](https://docs.astral.sh/uv/).
Start each service in a separate terminal from the repository root.

### Backend

```sh
cd backend
cp -n .env.example .env
uv sync --locked --python 3.12
```

For a new checkout, fill in `backend/.env` before starting the server.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled PostgreSQL URL including the TLS and channel binding parameters |
| `MIGRATION_DATABASE_URL` | Optional direct URL. If blank, Alembic derives the direct Neon hostname from the pooled URL. |
| `JWT_SECRET` | A random secret for this deployment. Generate once with `uv run python -c "import secrets; print(secrets.token_urlsafe(48))"`. Changing it invalidates existing sessions. |
| `COOKIE_SECURE` | Use `false` for local HTTP and `true` for HTTPS deployments. |
| `CORS_ORIGINS` | JSON array of exact trusted frontend origins, including ports. |

Keep database credentials and the signing secret in the backend only.
Run the following from `backend/`.

```sh
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --reload-dir app
```

The virtual environment lives in `backend/.venv`. Restart FastAPI after
changing the environment file. To evolve the schema, edit `app/db.py`, run
`uv run alembic revision --autogenerate -m "describe the change"`, review the
migration, then run `uv run alembic upgrade head` and `uv run alembic check`.

### Frontend

```sh
cd frontend
cp -n .env.example .env.local
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open [PrepPilot](http://127.0.0.1:3000) and select **Create account**.
Enter an email and a password of 12 to 128 characters. Add a study task,
mark it complete, then sign out and sign in to check persistence.

The frontend uses `NEXT_PUBLIC_API_URL` in `frontend/.env.local` (default
`http://127.0.0.1:8000`). Next.js forwards `/api/*` to FastAPI. The
[status page](http://127.0.0.1:3000/status) calls
[GET /health](http://127.0.0.1:8000/health) directly. This checks API
liveness only. Rebuild Next.js after changing its public API URL in production.

## Authentication and data access

Passwords are hashed with Argon2id. Signup and login issue a one-hour JWT
in an HttpOnly, SameSite=Strict cookie. FastAPI verifies the signature,
issuer, audience, expiry, user and active session. Logout revokes that session.
All auth and task requests require the header `X-PrepPilot: 1` and protected
requests also need the session cookie. See [API docs](http://127.0.0.1:8000/docs).

| FastAPI route | Action |
| --- | --- |
| `POST /auth/signup`, `POST /auth/login` | Start a session with email and password |
| `GET /auth/me`, `POST /auth/logout` | Read the profile or end the session |
| `GET /tasks`, `POST /tasks` | List personal tasks or add a title |
| `PATCH /tasks/{id}`, `DELETE /tasks/{id}` | Change completion or delete a task |

The API derives task ownership from the signed-in user. Other users' task IDs
return 404. Email verification, password recovery and login rate limiting
are outside this local setup.

## Checks

```sh
(cd backend && uv run --locked python -m pytest -q)
(cd frontend && npm run lint && npm run build)
```

Tests use isolated SQLite databases. They cover CORS, signup, login, JWT
validation, session revocation, input validation and cross-account isolation.

## Preparation data model

The diagram shows the preparation tables. The existing `login_sessions`
and `tasks` tables also reference `users`.

```mermaid
erDiagram
    users ||--o{ resumes : uploads
    users ||--o{ job_descriptions : adds
    users ||--o{ documents : uploads
    users ||--o{ interviews : attends
    users ||--o{ roadmaps : follows
    users ||--o{ skill_scores : receives
    documents ||--o{ document_chunks : contains
    users ||--o{ study_chats : owns
    documents |o--o{ study_chats : scopes
    study_chats ||--o{ study_turns : contains
    interviews ||--o{ questions : contains
    questions ||--o{ answers : receives
    answers ||--o{ evaluations : receives
```

- A child belongs to one parent. Deleting the parent cascades through its
  child rows. Scope reads and writes to the signed-in user through the parent
  chain, for example `evaluations → answers → questions → interviews.user_id`.
- The study assistant uses a SHA-256 content identifier as its storage key.
  It keeps extracted passages and discards the PDF bytes.
- Chunk indexes and question positions are nonnegative and unique within
  each parent. Record the embedding model alongside each vector. Compare
  embeddings only within the same model and dimension.
- Evaluation and skill scores use 0–100. Each new skill score records a
  point in time, so a topic can have multiple scores per user.
- Resume parsing results and roadmap schedules use JSONB on PostgreSQL.
  The migration enables the vector extension and leaves it installed on
  downgrade so that other applications can continue to use it.

## Resume and job description analyzer

Set `GROQ_API_KEY` in the ignored `backend/.env` file and restart FastAPI.
The default generation model is `openai/gpt-oss-20b`. Override `GROQ_MODEL` with a Groq model supporting strict structured outputs. Keep `GEMINI_API_KEY` for document and query embeddings.
Run `uv run alembic upgrade head` from `backend/` for a new environment.

In the dashboard, choose a resume PDF, extract its text, review it, then select
**Analyze with Groq**. The filter removes common contact details. Review names
and other identifying text before submission. Job descriptions accept a PDF
or pasted text. PDF limits are 5 MiB, 50 pages and 60,000 extracted characters.
Image-only PDFs require OCR before upload. The app stores extracted text and
validated results in Neon. It discards the uploaded PDF bytes.

All four endpoints use the signed-in session and the `X-PrepPilot: 1` header.

| Endpoint | Request | Success response |
| --- | --- | --- |
| POST `/api/resume/upload` | Multipart `file` | Resume ID and editable extracted text |
| POST `/api/resume/analyze` | JSON with `resume_id` and optional reviewed `text` | Skills, projects and education |
| GET `/api/resume/profile` | No body | Profile from the latest uploaded resume with a saved analysis |
| POST `/api/jd/analyze` | Form field `text` or multipart `file` | Role, required and preferred skills, responsibilities, experience and education |

Invalid model output triggers one correction attempt. Missing keys and provider
errors return an actionable error. Tests substitute model responses to exercise
validation and storage without sending personal data to an external service.

## Study assistant

Set `GEMINI_API_KEY` and `GROQ_API_KEY` in `backend/.env`, run the migrations above and open
**Dashboard → Study assistant**. Add a text PDF, select a file or **All materials**,
then ask a question. Expand a citation to see the supporting quote and page.
See the [Phase 5 guide](STUDY_ASSISTANT.md) for the retrieval algorithm, data
flow, API, benchmark and limitations.

## Adaptive mock interviewer

Run `uv run alembic upgrade head` from `backend/`, keep `GROQ_API_KEY` set, then
open **Dashboard → Mock interview**. Resume and job based interviews use your
latest analyzed resume or job description.

Each answer is scored on technical correctness (40%), completeness (25%),
practical understanding (20%) and clarity (15%). The server computes the total.

| Score | Next question |
| --- | --- |
| 75 and above | One level harder, new topic |
| 50 to 74 | Follow-up, same level |
| Below 50 | Fundamentals, one level easier |

A topic gets at most one extra question in a row. Topics averaging below 60 are
reported as weak. Repeat detection compares wording against this interview and
your recent ones, so a full paraphrase can still get through.

| Route | Action |
| --- | --- |
| `GET /interviews`, `POST /interviews` | History and defaults, or start |
| `GET /interviews/{id}` | Resume or review |
| `POST /interviews/{id}/answers` | Score an answer and get the next question |
| `POST /interviews/{id}/finish` | End early and save the report |

## LangGraph agents

After pulling these changes, run `uv sync --locked` and `uv run alembic upgrade head`.
LangGraph creates its own `checkpoint*` tables on first use.

- **Supervisor** (`POST /assistant`) routes to the resume, interview, learning or
  roadmap agent. Messages persist in the conversation's checkpoint.
- **Interview graph**: `locate → wait_answer (pause) → evaluate → record →
  next_action → interview_agent | report`.
- Questions, answers and scores live in the app tables. The checkpoint holds the
  paused position and any answer not yet scored.
- Model calls retry up to three times on rate limits and provider errors. After
  that, `POST /interviews/{id}/resume` or `POST /assistant/{id}/retry` continues
  from the failed step.
- A lease on each thread allows one run at a time. If the server dies mid-step,
  the thread unlocks after three minutes.
- Checkpoints contain answers and chat text and are not removed by row cascades.
  Delete the thread's checkpoint too if you add account or history deletion.
