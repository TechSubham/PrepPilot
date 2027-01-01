"""Brotli for complete JSON reads. Never collect or compress SSE chunks."""
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders


def accepts_br(header):
    for item in header.lower().split(","):
        coding, *params = item.strip().split(";")
        if coding.strip() == "br":
            try:
                return all(0 < float(p.split("=", 1)[1]) <= 1
                           for p in params if p.strip().startswith("q="))
            except ValueError:
                return False
    return False


class BrotliJSON:
    def __init__(self, app, compress):
        self.app = app
        self.compress = compress

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "GET":
            return await self.app(scope, receive, send)
        enabled = accepts_br(Headers(scope=scope).get("accept-encoding", ""))
        start = None

        async def output(message):
            nonlocal start
            if message["type"] == "http.response.start" and message["status"] == 200:
                headers = MutableHeaders(scope=message)
                if (headers.get("content-type", "").startswith("application/json")
                        and "content-encoding" not in headers and "set-cookie" not in headers
                        and "content-length" in headers):
                    headers.add_vary_header("Accept-Encoding")
                    if enabled and int(headers["content-length"]) >= 1024:
                        start = message
                        return
            if start is not None:
                if message["type"] == "http.response.body" and not message.get("more_body"):
                    body = message["body"]
                    packed = await run_in_threadpool(self.compress, body, quality=4)
                    if len(packed) < len(body):
                        headers = MutableHeaders(scope=start)
                        headers["Content-Encoding"] = "br"
                        headers["Content-Length"] = str(len(packed))
                        if "etag" in headers:
                            del headers["etag"]
                        message["body"] = packed
                await send(start)
                start = None
            await send(message)

        await self.app(scope, receive, output)
