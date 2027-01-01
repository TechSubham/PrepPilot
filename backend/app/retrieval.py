"""Page-aware chunking and hybrid retrieval for the signed-in user's library."""

import math
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException
from google import genai
from google.genai.errors import ClientError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import Settings
from .operations import provider_call, usage
from .db import Document, DocumentChunk

MODEL = "gemini-embedding-001"
DIMENSIONS = 768
MODEL_TAG = f"{MODEL}:{DIMENSIONS}"
CHUNK_SIZE = 1200
OVERLAP = 180
POOL = 20
TOP_K = 5


def clean_page(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).replace("\x00", "").replace("\xad", "")
    text = re.sub(r"(?<=\w)-\s*\n\s*(?=[a-z])", "", text)
    text = re.sub(r"[^\S\n]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def split_point(window: str, separators=("\n\n", "\n", ". ", "? ", "! ", " ")) -> int:
    """Prefer a paragraph boundary, recursively falling back to finer separators."""
    if not separators:
        return len(window)
    sep = separators[0]
    boundary = window.rfind(sep, len(window) // 2)
    if boundary >= 0:
        return boundary + len(sep)
    return split_point(window, separators[1:])


def chunks(pages: list[str]) -> list[tuple[int, str]]:
    pieces = []
    for page, raw in enumerate(pages, 1):
        text = clean_page(raw)
        start = 0
        while start < len(text):
            window = text[start : start + CHUNK_SIZE]
            last = start + len(window) == len(text)
            end = len(window) if last else split_point(window)
            content = window[:end].strip()
            if content:
                pieces.append((page, content))
            if last:
                break
            start += end - OVERLAP
    return pieces


def embed(
    settings: Settings, texts: list[str], *, query: bool = False
) -> list[list[float]]:
    key = settings.gemini_api_key
    if not key or not key.get_secret_value():
        raise HTTPException(503, "Gemini is not configured.")
    vectors = []
    try:
        with genai.Client(
            api_key=key.get_secret_value(), http_options={"timeout": 30000, "retry_options": {"attempts": 1}}
        ) as client:
            for start in range(0, len(texts), 64):
                batch = texts[start : start + 64]
                response = provider_call(
                    client.models.embed_content, provider="gemini",
                    model=MODEL,
                    contents=batch,
                    config={
                        "task_type": "RETRIEVAL_QUERY"
                        if query
                        else "RETRIEVAL_DOCUMENT",
                        "output_dimensionality": DIMENSIONS,
                    },
                )
                meta = getattr(response, "usage_metadata", None)
                total = getattr(meta, "total_token_count", None)
                count = getattr(meta, "prompt_token_count", None)
                if count is None:
                    count = total
                if count is None and response.embeddings:
                    stats = [getattr(getattr(item, "statistics", None), "token_count", None)
                             for item in response.embeddings]
                    if None not in stats:
                        count = sum(stats)
                usage(settings, "gemini", MODEL, count, total=total,
                      characters=getattr(getattr(response, "metadata", None),
                                         "billable_character_count", None))
                if not response.embeddings or len(response.embeddings) != len(batch):
                    raise ValueError("Incomplete embedding batch")
                for item in response.embeddings:
                    v = item.values
                    if (
                        not v
                        or len(v) != DIMENSIONS
                        or not all(map(math.isfinite, v))
                        or not any(v)
                    ):
                        raise ValueError("Invalid embedding")
                    vectors.append(v)
    except HTTPException:
        raise
    except ClientError as error:
        if error.code in (401, 403):
            raise HTTPException(
                502, "Gemini rejected the embedding API key. Check GEMINI_API_KEY."
            ) from None
        if error.code == 429:
            raise HTTPException(429, "Gemini embedding quota reached. Retry shortly.") from None
        raise HTTPException(
            502, "Gemini embedding request failed. Check the model and API configuration."
        ) from None
    except Exception:
        raise HTTPException(
            502, "Embedding failed. Check the Gemini quota and retry."
        ) from None
    return vectors


@dataclass(frozen=True)
class Passage:
    id: UUID
    document_id: UUID
    file_name: str
    page: int
    content: str
    similarity: float


STOP = set(
    "the and that what who which when how why where these those this from with about are can you have does did was were will would should could for its into explain please tell give describe according notes document documents pdf".split()
)


def terms(text):
    return [
        word
        for word in re.findall(r"[\w+#]+", text.casefold())
        if len(word) > 1 and word not in STOP
    ]


def rerank(
    question: str, semantic: list[Passage], lexical: list[Passage], k: int = TOP_K
):
    # Reciprocal rank fusion keeps the two engines' different score scales separate.
    fusion = defaultdict(float)
    for ranking in (semantic, lexical):
        for position, p in enumerate(ranking, 1):
            fusion[p.id] += 1 / (20 + position)
    keywords = set(terms(question))
    # Broad requests can apply to any topic without matching its vocabulary.
    overview = bool(
        re.fullmatch(
            r"(?:summari[sz]e(?: the main ideas| this(?: document| paper)?)?|which key terms should i review)[?.!]*",
            question.casefold().strip(),
        )
    )
    candidates = {p.id: p for p in semantic + lexical}
    scored = []
    for p in candidates.values():
        words = set(terms(p.content))
        coverage = len(words & keywords) / max(1, len(keywords))
        if not overview and p.similarity < 0.40 and not coverage:
            continue
        score = 0.65 * p.similarity + 0.20 * coverage + 0.15 * 10.5 * fusion[p.id]
        scored.append((score, p, words))
    selected = []
    seen = []
    for _, p, words in sorted(scored, key=lambda row: row[0], reverse=True):
        if any(len(words & prev) / max(1, len(words | prev)) > 0.85 for prev in seen):
            continue
        selected.append(p)
        seen.append(words)
        if len(selected) == k:
            break
    return selected


def retrieve(
    db: Session,
    uid: UUID,
    doc_id: UUID | None,
    question: str,
    vector: list[float],
    k: int = TOP_K,
):
    chunk = DocumentChunk
    distance = chunk.embedding.cosine_distance(vector)
    stmt = (
        select(
            chunk.id,
            chunk.document_id,
            Document.file_name,
            chunk.page_number,
            chunk.content,
            (1 - distance).label("similarity"),
        )
        .join(Document, Document.id == chunk.document_id)
        .where(
            Document.user_id == uid,
            Document.digest.is_not(None),
            chunk.embedding_model == MODEL_TAG,
            func.vector_dims(chunk.embedding) == DIMENSIONS,
            chunk.page_number.is_not(None),
        )
    )
    if doc_id:
        stmt = stmt.where(Document.id == doc_id)
    semantic = [
        Passage(*row)
        for row in db.execute(stmt.order_by(distance, chunk.id).limit(POOL))
    ]
    lexical = []
    keywords = list(dict.fromkeys(terms(question)))[:32]
    if keywords:
        query = func.websearch_to_tsquery("english", " OR ".join(keywords))
        tokens = func.to_tsvector("english", chunk.content)
        hits = stmt.where(tokens.bool_op("@@")(query)).order_by(
            func.ts_rank_cd(tokens, query).desc(), chunk.id
        )
        lexical = [Passage(*row) for row in db.execute(hits.limit(POOL))]
    return rerank(question, semantic, lexical, k)
