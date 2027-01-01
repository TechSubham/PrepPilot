"""Read-only GitHub MCP server. Run with python -I github_server.py over stdio."""
import base64
import json
import re
import sys
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

VERSION = "2025-06-18"
TOOL = {
    "name": "github_interview_snapshot",
    "description": "Read selected implementation excerpts from a public GitHub repository.",
    "annotations": {"readOnlyHint": True},
    "inputSchema": {
        "type": "object", "properties": {"url": {"type": "string"}},
        "required": ["url"], "additionalProperties": False,
    },
}
URL = re.compile(r"https://github\.com/([a-z0-9][a-z0-9-]{0,38})/([a-z0-9_.-]{1,104})/?", re.I | re.ASCII)
SOURCE = re.compile(r"\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|swift|rb|php|cs|cpp|cc|c|h|scala|dart|vue|svelte|sql|ex|exs|jl|r|m|lua|sol)$", re.I)
OMIT = re.compile(
    r"(^|/)(?:node_modules|vendor|dist|build|target|out|coverage|venv|env|generated|"
    r"migrations|fixtures|tests?|__tests__|third_party|deps|public|static|assets|"
    r"config|settings|secrets?|credentials?|keys?|examples?|docs)(/|$)|"
    r"(^|/)(test_|\.)|\.(min|bundle|generated|spec|test|config|d)\.|"
    r"secret|credential|password|private[_-]?key|api[_-]?key|\.env|service[_-]?account|"
    r"(^|/)(config|settings|env|local|production|development)[._-]", re.I,
)
SENSITIVE = re.compile(
    r"-----BEGIN [^-]*PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-|AKIA|AIza|xox[baprs]-)[\w-]{10,}|"
    r"[\w+.-]{1,20}://[^\s/:]+:[^\s]+@|bearer\s+[\w.-]{12,}|"
    r"eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-z0-9+/=_-]{48,}|"
    r"""(?:key|secret|token|pass(?:word|wd)?|pwd|auth|dsn|database_url)[\w.-]*['"]?\s*[:=]\s*(?:[rubf]*['"`]|[\w-]{16,})""",
    re.I,
)
IMPORTANT = re.compile(r"auth|login|checkout|payment|order|transaction|interview|middleware|controller|service|handler|route|model|repository|api|database", re.I)


class Problem(Exception):
    pass


def repository(url):
    match = URL.fullmatch(url) if isinstance(url, str) else None
    if match:
        owner, name = match.groups()
        name = name.removesuffix(".git")
        if name.strip(".") and len(name) <= 100:
            return f"{owner}/{name}"
    raise Problem(422, "Use a repository URL like https://github.com/owner/repo.")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def get(repo, resource, limit):
    request = Request(f"https://api.github.com/repos/{repo}/{resource}",
                      headers={"User-Agent": "PrepPilot", "Accept": "application/vnd.github+json"})
    try:
        with build_opener(NoRedirect).open(request, timeout=8) as response:
            raw = response.read(limit + 1)
    except HTTPError as exc:
        if exc.code in (403, 429):
            raise Problem(429, "GitHub read limit reached or access denied. Try again later.")
        if exc.code in (301, 404, 409, 422):
            raise Problem(422, "Check that the repository URL is current, public and non-empty.")
        raise
    if len(raw) > limit:
        raise Problem(422, "Repository response too large. Try a smaller project.")
    return json.loads(raw)


def candidates(tree):
    def rank(item):
        path = item["path"]
        name = path.split("/")[-1]
        return (-len(IMPORTANT.findall(name)), -bool(IMPORTANT.search(path)),
                -bool(re.match(r"(main|app|server|index)\.", name)), path.count("/"), path)

    eligible = [
        item for item in tree
        if item["type"] == "blob" and item["mode"] in ("100644", "100755")
        and 20 <= item["size"] <= 96_000
        and re.fullmatch(r"[a-zA-Z0-9_./@()+ -]{1,200}", item["path"])
        and SOURCE.search(item["path"]) and not OMIT.search(item["path"])
        and not SENSITIVE.search(item["path"])
    ]
    # Prefer breadth over taking every file from one directory.
    first, rest, seen = [], [], set()
    for item in sorted(eligible, key=rank):
        directory = item["path"].rpartition("/")[0]
        (rest if directory in seen else first).append(item)
        seen.add(directory)
    return first + rest


def snapshot(url):
    repo = repository(url)
    head = get(repo, "commits/HEAD", 6_000_000)
    commit = head["sha"]
    tree_id = head["commit"]["tree"]["sha"]
    if not all(re.fullmatch("[0-9a-f]{40}", value) for value in (commit, tree_id)):
        raise ValueError
    tree = get(repo, f"git/trees/{tree_id}?recursive=1", 10_000_000)
    files = {}
    for item in candidates(tree["tree"])[:9]:
        sha = item["sha"]
        if not re.fullmatch("[0-9a-f]{40}", sha):
            continue
        blob = get(repo, f"git/blobs/{sha}", 160_000)
        try:
            code = base64.b64decode(blob["content"]).decode("utf-8")
        except UnicodeDecodeError:
            continue
        lines = code.splitlines()
        if not code.strip() or "\x00" in code or max(map(len, lines), default=0) > 600:
            continue
        if SENSITIVE.search(code):
            continue
        start = next((i for i, line in enumerate(lines)
                      if re.search(r"\b(def|func|function|class|fn|impl|async|public)\b|=>|@\w+\.", line)), 0)
        files[item["path"]] = {"line": start + 1, "code": "\n".join(lines[start:])[:1800]}
        if len(files) == 6:
            break
    if not files:
        raise Problem(422, "No suitable source files found. Try another public code repository.")
    return {"repository": repo, "commit": commit, "files": files}


def dispatch(method, params):
    if method == "initialize":
        return {"protocolVersion": VERSION, "capabilities": {"tools": {}},
                "serverInfo": {"name": "preppilot-github", "version": "1.0"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method != "tools/call":
        raise Problem(-32601, "Method not found")
    if params.get("name") != TOOL["name"] or set(params.get("arguments", {})) != {"url"}:
        raise Problem(-32602, "Invalid tool or arguments")
    try:
        data = snapshot(params["arguments"]["url"])
        failed = False
    except Problem as exc:
        data = {"status": exc.args[0], "message": exc.args[1]}
        failed = True
    except (OSError, ValueError, KeyError, TypeError):
        data = {"status": 502, "message": "Could not read GitHub. Please retry."}
        failed = True
    return {"isError": failed, "content": [{"type": "text", "text": json.dumps(data)}]}


def serve():
    for line in sys.stdin:
        reply = {"jsonrpc": "2.0", "id": None}
        try:
            msg = json.loads(line)
            if "id" not in msg:
                continue
            reply["id"] = msg["id"]
            reply["result"] = dispatch(msg["method"], msg.get("params", {}))
        except Problem as exc:
            reply["error"] = {"code": exc.args[0], "message": exc.args[1]}
        except (ValueError, KeyError, TypeError, AttributeError):
            reply["error"] = {"code": -32600, "message": "Invalid request"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    serve()
