"""Provider-specific breaker shared by APIs and Celery via Redis."""
from contextlib import contextmanager
from uuid import uuid4

from fastapi import HTTPException

from .telemetry import active_store, log

FAILURES = 5
WINDOW = 60
COOLDOWN = 30
PROBE_TTL = 120


def unavailable():
    return HTTPException(503, "AI service is recovering. Please retry shortly.",
                         headers={"Retry-After": str(COOLDOWN)})


@contextmanager
def breaker(provider, transient):
    store = active_store.get()
    if not provider or store is None:
        yield
        return
    key = "pp:breaker:" + provider
    failures, opened, probe = key + ":errors", key + ":open", key + ":probe"
    owner = uuid4().hex
    testing = False
    try:
        blocked, count = store.mget(opened, failures)
        if blocked:
            raise unavailable()
        if count and int(count) >= FAILURES:
            if not store.set(probe, owner, nx=True, ex=PROBE_TTL):
                raise unavailable()
            testing = True
    except HTTPException:
        raise
    except Exception:
        log.warning("circuit_store_unavailable")
        yield
        return

    failed = False
    try:
        yield
    except Exception as exc:
        failed = transient(exc)
        raise
    finally:
        try:
            if failed:
                with store.pipeline() as pipe:
                    count, _ = pipe.incr(failures).expire(failures, WINDOW, nx=True).execute()
                if testing or count >= FAILURES:
                    with store.pipeline() as pipe:
                        pipe.setex(opened, COOLDOWN, 1)
                        pipe.setex(failures, COOLDOWN + PROBE_TTL, FAILURES)
                        pipe.execute()
                    log.warning("circuit_open provider=%s", provider)
            elif testing:
                store.delete(failures, opened)
            if testing and store.get(probe) == owner.encode():
                store.delete(probe)
        except Exception:
            log.warning("circuit_update_failed")
