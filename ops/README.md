# PrepPilot production operations

These files are opt-in. The web app can keep running locally with the development defaults.
Apply the migration before starting any updated API process, even with a single instance.

## Existing Render service

Use the existing web service and a background worker, both with root directory
`backend`. [render.yaml](render.yaml) is an optional **paid** Blueprint for a new
deployment. It specifies two API instances and one worker. Importing it alongside
existing services can create an additional bill.

| Setting | Command or value |
| --- | --- |
| Build on both services | `uv sync --locked --no-dev && uv pip install --python .venv/bin/python -r requirements-production.txt` |
| API pre-deploy, once per release | `.venv/bin/python -m app.prepare` |
| API start | `.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port $PORT --no-access-log` |
| Health check | `/ready` |
| Worker start | `.venv/bin/celery -A app.worker:app worker --loglevel=INFO --concurrency=1` |

If pre-deploy commands are unavailable, run preparation once from a trusted release
environment using the same backend build and direct connection before switching
traffic. This upgrades Alembic through `d7818a32bc11` and creates LangGraph tables.
Keep DDL out of replica startup. A separate migration owner needs to grant the
runtime role access to the application and checkpoint tables and sequences.
Plan an appropriate maintenance window for the first index build on large tables.

Set the following in server-side environment settings. Keep values out of Git,
logs and the frontend. Rotate any previously exposed keys and credentials first.

- Set `APP_ENV=production` and use HTTPS. This enforces Secure, HttpOnly,
  SameSite=Strict session cookies and requires PostgreSQL, Redis and a Celery broker.
- Share the same pooled `DATABASE_URL`, private `REDIS_URL` and
  `CELERY_BROKER_URL` across the API replicas and worker. Use PostgreSQL with
  pgvector, a runtime role without superuser or BYPASSRLS and TLS connections.
  Set `MIGRATION_DATABASE_URL` to the direct endpoint on the migration runner.
  Use Redis 7+ with authentication and certificate verification. For a TLS broker
  use `rediss://` with `ssl_cert_reqs=required`. Prefer a separate broker.
- Use the same high-entropy `JWT_SECRET` (at least 32 characters) on all API
  replicas. The worker needs a valid secret for settings validation. Configure
  `GEMINI_API_KEY` on both services and `GROQ_API_KEY` on the API. Optional
  `BRAVE_SEARCH_API_KEY` enables resource discovery.
- Set `CORS_ORIGINS` to a JSON array of trusted frontend origins. The frontend
  needs only `NEXT_PUBLIC_API_URL`, the public HTTPS origin of the API.
  Rebuild the frontend to update rewrites. Keep SSE buffering off.
- Render distributes requests across healthy web instances. Sessions, receipts,
  checkpoints, locks and job data live in shared stores. Sticky sessions and
  persistent local disks are unnecessary. Size connection budgets for each
  replica's SQLAlchemy pool (up to 15), checkpoint pool (up to 5), and the workers.
  Scale worker concurrency separately according to PDF memory use and queue depth.

## Runtime checks and API changes

- `GET /health` checks process liveness. `GET /ready` checks database access,
  the new role column and configured Redis. It does not check model availability
  or whether Celery is consuming jobs. Verify a real PDF upload in staging.
- Login and signup share a per-account limit of 10 per minute by default
  (`AUTH_REQUESTS_PER_MINUTE`) plus a peer limit of 120. Check the proxy's
  trusted client-address configuration. Authenticated POSTs except logout
  default to 30 per minute (`AI_REQUESTS_PER_MINUTE`). Honor `Retry-After`.
- Tasks, interview history, progress history, assistant threads, study library and
  study chat turns accept `limit` (default 20, maximum 100) and `offset` (default
  0). Use `X-Next-Offset` for the next page. Its absence indicates the end.
  Study library applies the same page to both lists. Older chat turns arrive
  in chronological order within each page. Search filters loaded items.
- For POST to `/tasks`, `/interviews`, `/roadmap`, `/study/ask` or
  `/study/ask/stream`, send a fresh UUID in `Idempotency-Key` per user action.
  Retry with the same key and payload to retrieve the saved resource. Receipts
  store an input digest and resource ID for the account lifetime. A changed
  payload or simultaneous conflicting submission can return 409. Concurrent
  requests can still incur model costs before the transaction commits.
- Complete JSON reads of at least 1 KiB negotiate Brotli when the compressed
  representation is smaller. Streams and cookie-setting responses are excluded.
- Browser timeouts are 20 seconds for reads and 240 seconds for writes and SSE.
  API PostgreSQL transactions limit each statement to 30 seconds and lock waits
  to 5 seconds. A client timeout can leave a server operation in progress.
  Redis circuit breakers pause each AI provider for 30 seconds after five
  transient failures within a minute, then admit a single recovery probe.

## Monitoring

New accounts have role `student`. A trusted database operator can grant
`admin` to a verified account by UUID with a parameterized update to
`users.role`. Revert the role to `student` to revoke access immediately. No
public route grants roles. Both roles retain the same data ownership checks.

With an authenticated admin session and `X-PrepPilot: 1`, request
`GET /admin/latency`. Redis aggregates the most recent 10,000 samples across
replicas over five minutes. The result includes count and nearest-rank p95 in
milliseconds per route and overall, including stream completion. Probes, unknown
routes, preflight requests and 401 responses are excluded.

Application JSON logs use route templates and `X-Request-ID` for correlation.
To export OpenTelemetry request and AI spans, set `OTEL_EXPORTER_OTLP_ENDPOINT`
to the collector base URL on the API. The exporter appends `/v1/traces`. Inject
`OTEL_EXPORTER_OTLP_HEADERS` as a process secret if needed. Without an endpoint,
no external collector receives spans. Use a trusted collector and limit retention.

## Automated releases

[verify.yml](../.github/workflows/verify.yml) runs backend tests with disposable
PostgreSQL and Redis services, rollout unit tests, frontend lint, Node tests and a
production build. The deploy job is disabled until configured.

1. Establish a working baseline with `/ready` and the new release settings.
   Disable direct Render auto-deploys so the checks run before release.
2. Create a GitHub `production` environment restricted to protected `main`.
   Set secret `RENDER_API_KEY` and variables `API_ORIGIN` (HTTPS origin without
   a path), `RENDER_API_SERVICE_ID` and `RENDER_WORKER_SERVICE_ID` (optional).
3. Set repository variable `RENDER_RELEASES_ENABLED=true`. Test the workflow
   against staging before enabling production credentials.

[release.py](release.py) records the live revisions, deploys the tested SHA,
waits for live status and checks readiness and rejection of unauthenticated task
access. A failed check triggers rollback only for a candidate still serving.
The worker is checked for live deployment status only. Verify queue processing
independently. If the Render API is unavailable, inspect the live IDs and restore
the previous successful deploy manually. Rollback covers API and worker code.
It leaves the database, external settings and frontend deployment unchanged.
Keep migrations backward compatible until the rollback window has elapsed.

## Encrypted database backups

[backup.yml](../.github/workflows/backup.yml) runs daily at 20:17 UTC
(01:47 India time the next day) and supports manual runs on `main`.

1. Create a private S3 bucket with public access blocked, versioning and a
   retention policy. Configure a KMS key and GitHub OIDC role restricted to
   this repository's `backups` environment. Grant uploads under `preppilot/`
   and only the necessary KMS and multipart-upload permissions. Keep recovery
   access separate.
2. Restrict the GitHub `backups` environment to protected `main`. Set variables
   `BACKUP_ROLE_ARN`, `BACKUP_REGION`, `BACKUP_BUCKET`, `BACKUP_KMS_KEY_ARN`
   and secrets `BACKUP_PGHOST`, `BACKUP_PGUSER`, `BACKUP_PGPASSWORD`,
   `BACKUP_PGDATABASE`. Use the direct database host and an isolated backup
   identity that can read every row, including tables protected by RLS.
   Check hosting network restrictions for the runner.
3. Enable repository variable `BACKUPS_ENABLED=true`, run manually, confirm the
   encrypted object exists and configure failure notifications.

The job checks that the archive can be parsed before uploading it. Periodically
download one with recovery credentials and restore into an **empty, isolated**
PostgreSQL database with pgvector available. Use `pg_restore --exit-on-error
--no-owner --no-privileges --dbname=preppilot_restore database.dump` with the
test host and role configured. Reapply grants, verify row counts, ownership
policies and checkpoint recovery, and run an application smoke test. The dump
excludes cluster roles, Redis data, temporary queued PDFs and deployment secrets.
