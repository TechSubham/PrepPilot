"""Bounded, signed Redis index pointing to verified study answers."""

import hashlib
import hmac
import json
import math
import re
import struct

from . import operations
from .retrieval import DIMENSIONS, MODEL_TAG

# A short list keeps lookup cost independent of library size on ordinary Redis.
MAX_CANDIDATES = 16
VECTOR = struct.Struct(f"!{DIMENSIONS}f")
ANSWER_PREFIX = "pp:answer:v2:"


def intent(question):
    """Restrict approximate matching to short prompts with compatible intent."""
    text = question.casefold().strip().rstrip("?.!")
    if len(text) > 240 or not re.fullmatch(r"[a-z '’-]+", text):
        return None
    if re.search(
        r"\b(no|not|never|without|except|exclude|excluding|avoid|only|instead|versus|vs|"
        r"compare|difference|between|before|after|more|less|least|most|minimum|maximum|"
        r"true|false|valid|invalid|enable|disable|allow|deny|pros|cons|advantages?|disadvantages?|and|or|increases?|decreases?)\b|n['’]t\b",
        text,
    ):
        return None
    text = re.sub(r"^(?:(?:can|could|would) you |please )+", "", text)
    for kind, pattern in (
        ("reason", r"(?:explain )?why "),
        ("process", r"(?:explain )?how "),
        ("concept", r"(?:what (?:is|are)|explain|define|describe|tell me about) "),
        ("list", r"(?:what|which|list|name) "),
        ("summary", r"(?:summari[sz]e|give me a summary of) "),
    ):
        if re.match(pattern, text):
            return kind
    return None


def unit_vector(values):
    if len(values) != DIMENSIONS:
        return None
    length = math.hypot(*values)
    if not length or not math.isfinite(length):
        return None
    return tuple(x / length for x in values)


class StudyCache:
    def __init__(self, store, settings, uid, doc_id, documents, history, question, prompt):
        self.store = store
        self.settings = settings
        scope = [uid, doc_id, documents, history, MODEL_TAG, settings.groq_model, prompt]
        context = hashlib.sha256(json.dumps(scope, sort_keys=True, default=str).encode())
        self.index = None
        if store is not None and settings.semantic_cache_enabled and (kind := intent(question)):
            # Similar sentences can refer to different protocols (e.g. TCP vs UDP).
            bucket = context.copy()
            acronyms = re.findall(r"\b[A-Z]{2,}\b", question)
            bucket.update(json.dumps([kind, acronyms]).encode())
            self.index = "pp:semantic:v1:" + bucket.hexdigest()
        context.update(question.encode())
        self.digest = context.digest()
        self.key = ANSWER_PREFIX + self.digest.hex()

    def exact(self, schema):
        return operations.cached(self.store, self.settings, self.key, schema)

    def similar(self, vector, schema):
        if not self.index or not (query := unit_vector(vector)):
            return None
        try:
            best = None
            threshold = self.settings.semantic_cache_threshold
            for entry in self.store.lrange(self.index, 0, MAX_CANDIDATES - 1):
                # 32-byte signature, 32-byte exact key digest, then float32s.
                if len(entry) != 64 + VECTOR.size:
                    continue
                mac, payload = entry[:32], entry[32:]
                expected = operations.signature(self.settings, self.index, payload)
                if not hmac.compare_digest(mac, expected):
                    continue
                digest = payload[:32]
                if digest == self.digest:
                    continue
                candidate = unit_vector(VECTOR.unpack_from(payload, 32))
                if candidate is None:
                    continue
                score = math.sumprod(query, candidate)
                if score >= threshold and (best is None or score > threshold):
                    best, threshold = digest, score
            if best is not None:
                # The original signed answer must still exist. Never extend its TTL
                # or index a paraphrase, which could drift away from the source.
                key = ANSWER_PREFIX + best.hex()
                return operations.cached(self.store, self.settings, key, schema)
        except Exception as exc:
            operations.log.warning("semantic_cache_read_failed error=%s", type(exc).__name__)
        return None

    def remember(self, answer, vector):
        if not operations.remember(self.store, self.settings, self.key, answer):
            return
        if not self.index or not (normalized := unit_vector(vector)):
            return
        try:
            payload = self.digest + VECTOR.pack(*normalized)
            entry = operations.signature(self.settings, self.index, payload) + payload
            with self.store.pipeline(transaction=True) as pipe:
                pipe.lpush(self.index, entry)
                pipe.ltrim(self.index, 0, MAX_CANDIDATES - 1)
                # Keep a busy bucket from retaining old vectors indefinitely.
                pipe.expire(self.index, self.settings.cache_ttl_seconds, nx=True)
                pipe.execute()
        except Exception as exc:
            operations.log.warning("semantic_cache_write_failed error=%s", type(exc).__name__)
