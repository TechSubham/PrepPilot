"""Shared provider instrumentation, rate limits and short-lived answer caching."""

import hashlib
import hmac
import json
from urllib.error import HTTPError, URLError

from fastapi import HTTPException
from tenacity import Retrying, retry_if_exception, stop_after_attempt, wait_random_exponential

from .breaker import breaker
from .telemetry import active_tracer, log


def redis_client(settings):
    if not settings.redis_url:
        if settings.celery_broker_url:
            raise RuntimeError("Background indexing also requires REDIS_URL.")
        return None
    from redis import Redis

    return Redis.from_url(
        settings.redis_url.get_secret_value(),
        socket_connect_timeout=2, socket_timeout=3, decode_responses=False,
    )


def limit(request, uid):
    store = request.app.state.redis
    if store is None or request.method != "POST" or request.url.path == "/auth/logout":
        return
    throttle(store, f"pp:limit:{uid}", request.app.state.settings.ai_requests_per_minute)


def limit_auth(request, email):
    store = request.app.state.redis
    if store is None:
        return
    settings = request.app.state.settings
    secret = settings.jwt_secret.get_secret_value().encode()
    for group, value, maximum in (
        ("account", email.lower(), settings.auth_requests_per_minute),
        ("peer", request.client.host if request.client else "unknown", 120),
    ):
        digest = hmac.digest(secret, value.encode(), "sha256").hex()
        throttle(store, f"pp:auth:{group}:{digest}", maximum)


def throttle(store, key, maximum):
    try:
        # Atomic fixed window starting on the first request.
        with store.pipeline(transaction=True) as pipe:
            count, _, ttl = pipe.incr(key).expire(key, 60, nx=True).ttl(key).execute()
    except Exception as exc:
        log.error("rate_limit_unavailable error=%s", type(exc).__name__)
        raise HTTPException(503, "Request limits unavailable. Try again shortly.") from None
    if count > maximum:
        raise HTTPException(429, "Too many requests. Try again shortly.",
                            headers={"Retry-After": str(max(ttl, 1))})


def cache_key(settings, uid, documents, question, history, model):
    context = [str(uid), documents, question, history, model, settings.groq_model]
    raw = json.dumps(context, sort_keys=True, default=str).encode()
    return "pp:answer:v1:" + hashlib.sha256(raw).hexdigest()


def signature(settings, key, payload):
    return hmac.digest(settings.jwt_secret.get_secret_value().encode(),
                       b"study-answer\x00" + key.encode() + payload, "sha256")


def cached(store, settings, key, schema):
    if store is None:
        return None
    try:
        entry = store.get(key)
        if entry:
            payload = entry[32:]
            if hmac.compare_digest(entry[:32], signature(settings, key, payload)):
                return schema.model_validate_json(payload).model_dump()["claims"]
            log.warning("answer_cache_invalid_signature")
    except Exception as exc:
        log.warning("answer_cache_read_failed error=%s", type(exc).__name__)
    return None


def remember(store, settings, key, answer):
    if store is None or not answer.claims:
        return
    payload = answer.model_dump_json().encode()
    try:
        store.setex(key, settings.cache_ttl_seconds, signature(settings, key, payload) + payload)
    except Exception as exc:
        log.warning("answer_cache_write_failed error=%s", type(exc).__name__)


def temporary(error):
    code = getattr(error, "code", None)
    if isinstance(error, HTTPError) or isinstance(code, int):
        return code in (408, 429, 500, 502, 503, 504)
    # Gemini SDK versions use either httpx or httpx2.
    if type(error).__module__.split(".")[0] in ("httpx", "httpx2"):
        return type(error).__name__ in {"ReadTimeout", "ConnectTimeout", "ConnectError", "ReadError"}
    return isinstance(error, (TimeoutError, ConnectionError, URLError))


def provider_call(fn, *args, provider=None, **kwargs):
    def warn(state):
        log.warning("provider_retry attempt=%d error=%s", state.attempt_number,
                    type(state.outcome.exception()).__name__)

    retry = Retrying(
        retry=retry_if_exception(temporary), stop=stop_after_attempt(3),
        wait=wait_random_exponential(multiplier=0.5, max=3), before_sleep=warn,
        reraise=True,
    )
    with breaker(provider, temporary), active_tracer.get().start_as_current_span(
        f"ai.{provider or 'provider'}", record_exception=False, set_status_on_exception=False,
    ):
        return retry(fn, *args, **kwargs)


def usage(settings, provider, model, inputs, outputs=0, total=None, characters=None):
    cost = None
    if provider == "gemini":
        price = settings.gemini_embedding_usd_per_million
        if price is not None and inputs is not None:
            cost = inputs * price / 1_000_000
    else:
        prices = settings.groq_input_usd_per_million, settings.groq_output_usd_per_million
        if None not in (*prices, inputs, outputs):
            cost = (inputs * prices[0] + outputs * prices[1]) / 1_000_000
    log.info("ai_usage provider=%s model=%s input_tokens=%s output_tokens=%s "
             "total_tokens=%s billable_characters=%s estimated_usd=%s",
             provider, model, inputs, outputs, total, characters, cost)
