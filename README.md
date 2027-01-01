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
return 404. Redis limits signup and login attempts by account and client.
Email verification and password recovery are outside this local setup.
See [Production operations](ops/README.md) for pagination, idempotency, roles,
metrics, backups and the optional Render rollout.

## Checks

```sh
(cd backend && uv run --locked python -m pytest -q)
(cd frontend && npm run lint && npm test && npm run build)
```

Local tests use isolated SQLite databases. CI also exercises PostgreSQL and Redis. They cover CORS, signup, login, JWT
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

## Progress dashboard and revision assistant

Open **Dashboard** after completing a roadmap quiz or mock interview. The
Recharts graph displays the average of the most recent scores across measured
topics, weighted equally. Pick one topic to see its assessment history. Change
is the latest score minus the preceding score in percentage points. New topics
have no delta. Topics below 60% are highlighted for revision. Paused interviews
can be resumed from history and affect progress only when finalized.

The dashboard uses `GET /progress?timezone=Asia%2FKolkata` with the browser's
time zone and links to the latest 20 sessions. Schedule day one is the day the
schedule was generated, or the plan creation day for older schedules. Checking
off a block updates the same saved roadmap. No new migration is required.

Select a topic and choose **Generate revision notes**. The authenticated
`POST /progress/revision` endpoint accepts a JSON body such as
`{"topic":"DBMS"}`. It uses recent interview feedback or diagnostic exercises
plus score changes. Notes are generated on demand with `GROQ_API_KEY`. If
generation is unavailable the page shows a review based on saved results.

The resource panel links to topic videos, Shorts and searches. For direct
Instagram Reel suggestions, optionally set `BRAVE_SEARCH_API_KEY` in
`backend/.env` and restart FastAPI. Generating notes then sends the selected
topic to Brave Search for up to three Instagram Reel links. Search availability
and API quotas apply. Scores, answers and feedback are excluded from that query.

## GitHub project interviews

Open **Dashboard → Mock interview → GitHub repository**. Enter a public
repository such as `https://github.com/TechSubham/Food-Ordering-Software-backend`,
choose a role and optionally add a focus such as payment verification. Expand
the source list to inspect the selected files on GitHub at the saved commit.

The backend needs `GROQ_API_KEY`, outbound HTTPS to GitHub and Groq, and
permission to start a local Python subprocess. No GitHub token, separate MCP
installation or additional migration is needed. Private repositories are unsupported.

For API clients, send `kind: "github"` and `repository_url` alongside the usual
role, difficulty, question count and optional focus in `POST /interviews`.
The bundled MCP client launches `app/github_server.py` over stdio, discovers
`github_interview_snapshot` and invokes that read-only tool once per new session.
It reads the default branch commit, recursive tree and up to nine blobs by SHA
using anonymous GitHub API requests. GitHub rate limits apply. No repository
code is executed. Large or truncated trees can reduce coverage.

Up to six excerpts of 1,800 characters each are stored in the interview setup
and sent to Groq for questions and scoring, including after resume. The model
must name a file and identifier present in its excerpt. The browser receives
source links and generated feedback. File filters and credential detection
are best effort. Use only public code you can share and review it for secrets.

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
- Tenacity makes up to three attempts per model call for temporary failures. After
  that, `POST /interviews/{id}/resume` or `POST /assistant/{id}/retry` continues
  from the failed step.
- A lease on each thread allows one run at a time. If the server dies mid-step,
  the thread unlocks after six minutes.
- Checkpoints contain answers and chat text and are not removed by row cascades.
  Delete the thread's checkpoint too if you add account or history deletion.

## Production services

Use the same settings and code release for the API and worker. Set up a private
Redis 7+ service. Use TLS and authentication outside local development, and keep
Redis private because it contains excerpts, job status and temporary PDF data.
Allow adequate memory for queued uploads and use a separate broker instance for
production. The following local configuration uses two logical databases.

```dotenv
REDIS_URL=redis://127.0.0.1:6379/0
CELERY_BROKER_URL=redis://127.0.0.1:6379/1
AI_REQUESTS_PER_MINUTE=30
CACHE_TTL_SECONDS=600
```

From `backend/` install the production dependencies and apply migrations before
enabling traffic. Use `APP_ENV=production` for HTTPS deployments. Run the worker and API in separate processes. Use the virtual
environment binaries after installing the additional requirements. Repeat the
requirements install after a fresh `uv sync`.

```sh
uv sync --locked
uv pip install -r requirements-production.txt
.venv/bin/python -m app.prepare
.venv/bin/celery -A app.worker:app worker --loglevel=INFO
```

```sh
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

- Use a runtime PostgreSQL role without superuser or BYPASSRLS privileges.
  Migration `c491bcdf01a2` forces ownership checks on documents, chunks, study
  chats and turns. The app binds the authenticated account to each transaction.
  Deploy the compatible API and worker before activating the policies on a
  running installation. Retain the explicit ownership filters in application code.
- Redis limits authenticated POST requests per account except logout. Exceeding
  the fixed 60-second window returns 429 with Retry-After. A limiter outage returns
  503. Cache errors alone fall back to retrieval. In local development without REDIS_URL, caching and
  rate limits are disabled. Without CELERY_BROKER_URL, uploads run inline.
- Study and the Assistant learning agent share a signed Redis cache for verified,
  nonempty answers. Exact hits skip embedding. Eligible paraphrases use the
  query embedding to find a previous answer before passage retrieval and generation.
  The default cosine threshold is `SEMANTIC_CACHE_THRESHOLD=0.95` (range 0.90–1).
  Set `SEMANTIC_CACHE_ENABLED=false` to keep only exact matching. No Redis
  extensions or database migrations are needed. See the
  [study cache guide](STUDY_ASSISTANT.md#answer-cache) for scope and limits.
  Bump cache versions after changing chunking or verification rules.
  The cache signature checks integrity, not confidentiality.
- Worker jobs expire after an hour. PDFs are staged in Redis until processing
  completes or the TTL expires. Only account and job IDs are passed to Celery.
  Monitor queue depth, failure logs and Redis capacity. If the worker is down,
  queued jobs can expire and users will need to upload again.
- Keep response buffering off on the study SSE route. The first event follows
  validation and saving. A disconnected client can reopen its saved chat.
- Look for `ai_usage` in Python logs for provider, model, reported token counts
  and estimated USD per call. To enable estimates, supply your contracted USD
  prices per million tokens in `GEMINI_EMBEDDING_USD_PER_MILLION`,
  `GROQ_INPUT_USD_PER_MILLION` and `GROQ_OUTPUT_USD_PER_MILLION`. Missing
  counts or prices yield None. Gemini may report only billable characters.
  Aggregate logs externally for historical costs and reconcile with provider bills.
- To run Redis integration tests without a server, install
  `uv pip install 'fakeredis>=2.38,<3'` and run `.venv/bin/python -m pytest -q`.
  Verify queue delivery and row isolation with two test accounts in staging before rollout.
