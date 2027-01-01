import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, mergeRows, page, request } from "../src/lib/account.ts";

test("retries a keyed create once using the original key and payload", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) throw new TypeError("Network interrupted");
    return Response.json({ id: "created" }, { status: 201 });
  });
  const item = await request("/tasks", "POST", { title: "Practice" });
  assert.equal(item.id, "created");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "/api/tasks");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.ok(calls[0].options.headers["Idempotency-Key"]);
  assert.deepEqual(calls[0], calls[1]);
});

test("non-keyed writes and HTTP errors are never automatically repeated", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/auth/login")) throw new TypeError("Disconnected");
    return Response.json({ detail: "Slow down" }, { status: 429 });
  });
  await assert.rejects(request("/auth/login", "POST"), TypeError);
  await assert.rejects(request("/interviews", "POST"), (e) =>
    e instanceof ApiError && e.status === 429 && e.message === "Slow down",
  );
  assert.equal(fetch.mock.callCount(), 2);
});

test("pagination preserves query parameters and merges overlapping rows", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "/api/progress?timezone=UTC&offset=20");
    return Response.json([{ id: "2" }, { id: "3" }], {
      headers: { "X-Next-Offset": "40" },
    });
  });
  const result = await page("/progress?timezone=UTC", 20);
  assert.equal(result.next, 40);
  const rows = mergeRows([{ id: "1" }, { id: "2" }], result.data);
  assert.deepEqual(rows.map((row) => row.id), ["1", "2", "3"]);
});
