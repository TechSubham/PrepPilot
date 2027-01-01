# Phase 5 · Study assistant

Retrieval-augmented generation (RAG) gives Groq relevant passages from the signed-in student's library each time they ask a question. Uploading a PDF creates a searchable collection of text. It does not train the model.

## Try it

1. Sign in to PrepPilot and choose **Dashboard → Study assistant**.
2. Click **Add PDF**. A successful upload selects that file for a new conversation.
3. Ask a question about the text. Expand the filename and page under an answer to read its supporting quote.
4. Continue in that chat for follow-ups. Select **New chat** to clear the conversational context, or **All materials** to search across your library. Reopen a saved chat under **Conversations**.

For example, a two-page test PDF described invoice backups on page 2. The assistant found the six-hour backup interval. The follow-up “How long are they kept?” produced a 30-day answer with this evidence from page 2.

> The snapshots are retained for 30 days.

An unrelated football question returned insufficient evidence. An empty answer is an intentional result when the selected text cannot support an answer.

## Running locally

Use the [project setup instructions](README.md#run-locally) on a fresh checkout. Configure the ignored `backend/.env` with the Neon connection, JWT secret and both `GEMINI_API_KEY` (embeddings) and `GROQ_API_KEY` (generation). The database needs the vector extension enabled by the migrations. The generation model comes from `GROQ_MODEL` and defaults to `openai/gpt-oss-20b`. The separate embedding model and vector size are in [retrieval.py](backend/app/retrieval.py).

With dependencies installed, start each service in its own terminal from the project root.

```sh
cd backend
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --reload-dir app
```

```sh
cd frontend
npm run dev -- --hostname 127.0.0.1
```

Open [PrepPilot](http://127.0.0.1:3000). Use the same hostname throughout the session so the browser sends the login cookie.

## How a question becomes a cited answer

```mermaid
flowchart TD
    PDF[PDF upload] --> Extract[Extract and clean each page]
    Extract --> Split[Overlapping passages]
    Split --> Embed[Gemini document embeddings]
    Embed --> DB[(Neon PostgreSQL and pgvector)]
    Q[Question and recent topic] --> QE[Gemini query embedding]
    QE --> V[Cosine search]
    Q --> F[Full-text search]
    DB --> V
    DB --> F
    V --> R[Merge, rerank and remove duplicates]
    F --> R
    R --> G[Groq with up to five passages]
    G --> C[Check source IDs and quotes]
    C --> UI[Save and display a cited answer or insufficient evidence]
```

### Day 7 · Ingestion

[study.py](backend/app/study.py) receives the file. [analyzer.py](backend/app/analyzer.py) provides the shared pypdf reader. [retrieval.py](backend/app/retrieval.py) cleans, splits and embeds text.

1. Check the file size and compute its SHA-256 digest. Matching bytes from the same account reuse the existing record. A database uniqueness constraint handles simultaneous duplicate uploads.
2. Check the PDF signature and reject corrupt, locked or oversized files. Study limits are 15 MiB, 200 pages and 400,000 extracted characters including page separators. The resume analyzer keeps its separate limits.
3. Extract pages individually. Normalize Unicode and whitespace, strip nulls and soft hyphens, and repair common words split by line-end hyphens. Skip blank pages while preserving one-based PDF page numbers. Printed page labels may differ.
4. Work within one page at a time. For a window of 1,200 characters, recursively look for a break in the second half, trying paragraph, line, sentence and word boundaries before a hard cut. Start the next window 180 characters before the cut to preserve context. Final whitespace trimming can shorten the overlap.
5. Send batches of up to 64 passages to `gemini-embedding-001` with task type `RETRIEVAL_DOCUMENT`. Each passage gets 768 numbers representing its meaning. Reject incomplete batches, incorrect dimensions, nonfinite values and zero vectors.
6. Save the document and all chunks in one transaction only after embedding succeeds. An embedding failure leaves no partially indexed PDF. In worker mode, Redis holds the original bytes until completion or a one-hour expiry.

### Day 8 · Retrieval and answering

The FastAPI handler verifies the session and resolves the account and optional PDF before calling Gemini. Each question has a 1,200-character limit. A query embedding uses the same model and dimension with task type `RETRIEVAL_QUERY`.

#### Answer cache

With `REDIS_URL` set, the Study endpoints (including SSE) and the Assistant learning agent check for an exact answer before calling Gemini. A miss uses the normal query embedding for a second, semantic lookup. A semantic hit skips passage retrieval and Groq answer generation. Assistant routing still runs. Both paths keep the original citations and save the new question normally.

The [cache](backend/app/study_cache.py) isolates each account, selected PDF or all-materials scope, sorted document IDs and digests, recent history, prompt and model versions. A new turn changes the history, so repeating a question within the same chat usually misses. To test reuse, start two fresh chats with the same sources. Try “What is a database index?” followed by “Explain database indexing”. Look for `study_cache_hit kind=semantic`, `study_cache_hit kind=exact` or `study_cache_miss` in backend logs.

Only short English questions matching supported patterns qualify. The cache separates question types and uppercase acronyms and skips numbers, common negations, comparisons and queries expanded with prior context. Each bucket holds at most 16 signed vectors and references. The backend computes cosine similarity locally and checks the closest qualifying answer's signature, expiry and schema. Empty results and paraphrase hits never seed the index. Answers expire after `CACHE_TTL_SECONDS` (default 600). Buckets expire on the same interval measured from their first insertion. Redis holds embeddings and excerpts, so keep it private.

`SEMANTIC_CACHE_THRESHOLD` defaults to 0.95. Similar wording can hide differences in meaning. Test representative paraphrases and similar questions with different answers before tuning it. Set `SEMANTIC_CACHE_ENABLED=false` to disable approximate reuse. Cache errors fall back to normal retrieval. The independent request limiter still requires Redis when configured.

#### Retrieval on a miss

Two searches run over the permitted documents. Both constrain the account, selected file if any, embedding model, dimension and availability of page metadata.

| Search | How it works | What it helps with |
| --- | --- | --- |
| Semantic | pgvector orders by cosine distance and returns up to 20 passages. Similarity equals one minus distance. | Paraphrases such as “save copies” and “back up” |
| Keyword | PostgreSQL English full-text search joins up to 32 distinct terms with OR and ranks up to 20 matches with `ts_rank_cd`. | Names, terminology and identifiers |

After reranking, Groq receives the question, recent conversation context and up to five numbered passages. The system instruction treats the supplied text as untrusted material, asks for evidence from the passages alone and permits an empty result. The Groq Chat Completions API requests strict JSON schema output.

For each point Groq supplies an answer, a passage number and a continuous quote. Pydantic checks the structure and limits responses to six points. FastAPI checks that each passage exists and that the quote occurs in its text after whitespace normalization. The server gets the filename, page and IDs from the database. Invalid responses get one correction attempt. A second failure returns an error and leaves the chat unchanged. The [Next.js page](frontend/src/app/study/page.tsx) displays each point with an expandable citation.

### Day 9 · Ranking, history and reliability

**Reranking.** Each result earns `1 / (20 + rank)` for each list in which it occurs, with ranks starting at one. This is reciprocal rank fusion. Multiplying the sum by 10.5 gives a maximum of one for a passage ranked first by both searches. The final score uses the following weights.

```text
0.65 × cosine similarity
+ 0.20 × fraction of distinct question keywords found in the passage
+ 0.15 × normalized reciprocal rank fusion
```

The reranker drops candidates with similarity below 0.40 and no keyword overlap. Generic overview requests such as the two suggested questions skip that filter because they may contain no subject words. It then skips passages whose word sets have more than 85% Jaccard similarity to a higher-ranked selection. The weights, threshold and top-five limit are starting choices that can be tuned against representative study materials.

**Conversation memory.** The database retains the full chat. Generation uses up to three recent turns, with previous answers capped at 800 characters each. For short questions or common English pronouns, retrieval appends part of the previous question and answer to clarify the topic. The prompt instructs Groq to use history only for clarification. Each answer still needs fresh document evidence. A chat keeps its original scope. An all-materials chat searches the current library on every turn.

**Conflicting updates.** The client sends the last visible turn ID when continuing a chat. The backend checks it before generation and again under a PostgreSQL row lock before saving. A stale tab gets HTTP 409 and can reopen the conversation. The backend releases database transactions during model calls.

**Insufficient evidence.** When no passages survive retrieval, the backend skips answer generation. Groq can also return an empty list when the retrieved text cannot answer the question. Both cases produce an explicit insufficient-evidence message. A provider outage or invalid response is surfaced separately.

## Data and API

The [Alembic migration](backend/migrations/versions/45ce90d275b1_study_assistant.py) extends the existing schema. See [SQLAlchemy models](backend/app/db.py).

| Table | Stored information |
| --- | --- |
| `documents` | Owner, filename, content type, digest, content identifier and page count |
| `document_chunks` | Document ID, zero-based index, PDF page, cleaned text, model tag and pgvector embedding |
| `study_chats` | Owner, title from the first question and optional document scope |
| `study_turns` | Chat ID, question, timestamp and JSONB answer points with quotes and source metadata |

Next.js forwards these browser paths to FastAPI with the initial `/api` removed. All routes use the existing HttpOnly JWT session and `X-PrepPilot: 1` header. The server derives ownership from the session. Other accounts cannot select a document or open a chat by supplying its UUID.

| Browser request | Input | Returns |
| --- | --- | --- |
| GET `/api/study` | None | Library and conversation list |
| POST `/api/study/documents` | Multipart field `file` | Document ID, name and page count |
| GET `/api/study/jobs/{job_id}` | Owner session | Queued, indexing, ready with document, or failed |
| POST `/api/study/ask/stream` | Same body as ask | Verified answer deltas and a final saved reply over SSE |
| POST `/api/study/ask` | JSON question and optional scope or chat IDs | Chat metadata and saved turn |
| GET `/api/study/chats/{chat_id}` | Owned chat ID | Ordered turns and citations |

With Celery enabled, PDF submission returns HTTP 202 with a job ID. Poll the
job route until ready. The study page handles either upload mode. For SSE,
POST with the application header and consume the fetch response stream. Each
`delta` carries a zero-based claim index and a claim with the next text fragment.
The `done` event carries the full saved chat and turn. The API checks verbatim
quotes and rejects numbers unsupported by those quotes before sending text.
These checks cannot guarantee that every interpretation is correct.

For a new chat across the library, send `{"question":"How often are invoices backed up?"}`. Add `document_id` to restrict the chat to one PDF. For a follow-up, use the previous response's `chat.id` and `turn.id` as `chat_id` and `previous_turn_id`.

## Reproduce the checks

Run from the project root with the backend environment configured.

```sh
(cd backend && uv run --locked python -m pytest -q)
(cd frontend && npm run lint && npm run build)
(cd backend && uv run --locked alembic check)
(cd backend && uv run --locked python -m evaluation.retrieval)
```

The [automated study tests](backend/tests/test_study.py) use temporary SQLite data and substitute provider calls. They cover splitting, overlap, ranking, duplicate uploads, unsupported citations, follow-ups, stale chat requests and account separation.

The [live retrieval benchmark](backend/evaluation/retrieval.py) uses the configured Gemini embedding service and PostgreSQL database. It creates synthetic passages in a transaction that rolls back. It checks user and document filtering and prints the ranked page numbers for ten questions, each with one labeled page.

| Metric | What it measures | Observed run |
| --- | --- | --- |
| Hit@1 | Correct passage came first | 10/10 |
| Recall@5 | Correct passage appeared in the top five | 10/10 |
| MRR@5 | Mean reciprocal rank, with zero for a miss | 1.00 |

This is a small retrieval regression test. It does not measure overall answer accuracy. To evaluate real course material, add representative passages and labeled questions to `PAGES` and `CASES`, including similar topics with conflicting details. Separately review whether each cited quote supports the generated answer and whether unrelated questions are declined.

## Limits and privacy

- Gemini processes extracted text during indexing and embeds search queries. Groq processes questions, selected passages and limited history during answering. Only upload material you can share with both providers. The app stores cleaned passages and chats in Neon. There is no original PDF viewer or self-service deletion control in this version.
- Image-only scans need OCR before upload. Diagram content and complicated table layouts may be missed by text extraction. Page references use physical PDF order.
- A verified quote proves the passage exists. It cannot guarantee the model interpreted it correctly. Broad summaries are limited to the retrieved passages and can omit parts of a long paper.
- Uploads run in Celery when configured and synchronously otherwise. Both use Gemini quota. Large files can hit timeouts or rate limits. Embedding failures can be retried. Switching embedding models or dimensions requires re-embedding existing documents.
- Exact cosine search and on-demand English full-text search are intended for personal libraries. Benchmark latency before scaling to large collections. Only the semantic search is independent of the English keyword configuration.
