"""Single-purpose MCP client for the bundled GitHub stdio server."""
import asyncio
import json
import sys
from pathlib import Path

from fastapi import HTTPException

from .github_server import TOOL, VERSION, Problem, repository


async def exchange(process, url):
    async def send(method, params, number=None):
        message = {"jsonrpc": "2.0", "method": method, "params": params}
        if number is not None:
            message["id"] = number
        process.stdin.write(json.dumps(message).encode() + b"\n")
        await process.stdin.drain()
        if number is None:
            return
        reply = json.loads(await process.stdout.readline())
        if reply["jsonrpc"] != "2.0" or reply["id"] != number:
            raise ValueError
        return reply["result"]

    server = await send("initialize", {
        "protocolVersion": VERSION, "capabilities": {},
        "clientInfo": {"name": "preppilot", "version": "1.0"},
    }, 1)
    if server["protocolVersion"] != VERSION or "tools" not in server["capabilities"]:
        raise ValueError
    await send("notifications/initialized", {})
    tools = await send("tools/list", {}, 2)
    if TOOL["name"] not in [tool["name"] for tool in tools["tools"]]:
        raise ValueError
    result = await send("tools/call", {"name": TOOL["name"], "arguments": {"url": url}}, 3)
    data = json.loads(result["content"][0]["text"])
    if result.get("isError"):
        raise HTTPException(data["status"], data["message"])
    return data


async def _read(url):
    process = await asyncio.create_subprocess_exec(
        sys.executable, "-I", str(Path(__file__).with_name("github_server.py")),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, env={}, limit=256_000,
    )
    try:
        return await asyncio.wait_for(exchange(process, url), timeout=35)
    finally:
        process.stdin.close()
        try:
            await asyncio.wait_for(process.wait(), timeout=1)
        except TimeoutError:
            process.kill()
            await process.wait()


def read_repository(url):
    try:
        repository(url)
        return asyncio.run(_read(url))
    except Problem as exc:
        raise HTTPException(*exc.args) from None
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        raise HTTPException(502, "GitHub MCP server unavailable. Please retry.") from None
