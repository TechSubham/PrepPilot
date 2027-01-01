"""Guard a Render API rollout and optional worker update. Never roll back DDL."""
import json
import os
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def render(service, path, body=None):
    if not re.fullmatch(r"srv-[a-zA-Z0-9-]+", service):
        raise ValueError("Expected a Render service ID")
    req = Request(
        f"https://api.render.com/v1/services/{service}/{path}",
        headers={"Authorization": "Bearer " + os.environ["RENDER_API_KEY"],
                 "Content-Type": "application/json", "Accept": "application/json"},
        data=json.dumps(body).encode() if body is not None else None,
    )
    with urlopen(req, timeout=20) as res:
        return json.load(res)


def current(service):
    items = render(service, "deploys?limit=50")
    return next((entry["deploy"]["id"] for entry in items
                 if entry["deploy"]["status"] == "live"), None)


def wait_live(service, target):
    deadline = time.monotonic() + 1200
    while time.monotonic() < deadline:
        try:
            status = render(service, f"deploys/{target}")["status"]
        except (URLError, TimeoutError):
            time.sleep(15)
            continue
        if status == "live":
            return
        if status.endswith("failed") or status in ("canceled", "deactivated"):
            raise RuntimeError("Render deploy ended with " + status)
        time.sleep(12)
    raise TimeoutError("Timed out waiting for Render deployment")


def healthy(base):
    try:
        with urlopen(base + "/ready", timeout=10) as res:
            if json.load(res).get("status") != "ready":
                return False
        try:
            with urlopen(Request(base + "/tasks", headers={"X-PrepPilot": "1"}), timeout=10):
                return False
        except HTTPError as exc:
            return exc.code == 401
    except (URLError, TimeoutError, ValueError, OSError):
        return False


def verify(base):
    for _ in range(3):
        if healthy(base):
            return
        time.sleep(10)
    raise RuntimeError("Readiness or authentication smoke check failed")


def release(base, services, sha):
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+", base):
        raise ValueError("Expected an HTTPS API origin without a path")
    before = {service: current(service) for service in services}
    if not all(before.values()):
        raise RuntimeError("Establish a healthy baseline deployment before enabling releases")
    verify(base)
    candidates = {}
    try:
        for service in services:
            candidate = render(service, "deploys", {"commitId": sha})["id"]
            candidates[service] = candidate
            wait_live(service, candidate)
            verify(base)
    except Exception:
        # Only revert our own live revisions. A failed build normally leaves
        # the old revision serving, and a newer release must never be undone.
        for service, target in reversed(candidates.items()):
            if current(service) == target:
                print("Rolling back", service, "to", before[service], flush=True)
                rollback = render(service, "rollback", {"deployId": before[service]})
                wait_live(service, rollback["id"])
        verify(base)
        raise


if __name__ == "__main__":
    ids = [os.environ["RENDER_API_SERVICE_ID"]]
    if worker := os.getenv("RENDER_WORKER_SERVICE_ID"):
        ids.append(worker)
    release(os.environ["API_ORIGIN"].rstrip("/"), ids, os.environ["GITHUB_SHA"])
