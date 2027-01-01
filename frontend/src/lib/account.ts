export type User = { id: string; email: string };
export type Task = { id: string; title: string; completed: boolean };

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function send(path: string, method: string, body?: unknown) {
  const multipart = body instanceof FormData;
  // Only retry operations with a durable server receipt, reusing the original key.
  const key =
    method === "POST" && ["/tasks", "/roadmap", "/interviews"].includes(path)
      ? crypto.randomUUID()
      : undefined;
  const options: RequestInit = {
    method,
    cache: "no-store",
    headers: {
      "X-PrepPilot": "1",
      ...(key ? { "Idempotency-Key": key } : {}),
      ...(multipart ? {} : { "Content-Type": "application/json" }),
    },
    signal: AbortSignal.timeout(method === "GET" ? 20000 : 240000),
    body: multipart ? body : body ? JSON.stringify(body) : undefined,
  };
  const call = () => fetch("/api" + path, options);
  const response = await call().catch((err) => {
    if (key && err instanceof TypeError && !options.signal?.aborted)
      return call();
    throw err;
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      error?.detail ?? "Cannot reach the server. Please try again.",
    );
  }
  return response;
}

export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await send(path, method, body);
  return response.status === 204 ? (undefined as T) : response.json();
}

export async function page<T>(path: string, offset = 0) {
  const suffix = offset
    ? (path.includes("?") ? "&" : "?") + "offset=" + offset
    : "";
  const response = await send(path + suffix, "GET");
  return {
    data: (await response.json()) as T,
    next: Number(response.headers.get("X-Next-Offset")),
  };
}

export function mergeRows<T extends { id: string }>(items: T[], more: T[]) {
  const ids = new Set(items.map((item) => item.id));
  return [...items, ...more.filter((item) => !ids.has(item.id))];
}

export function errorMessage(error: unknown) {
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "This request timed out. Check your saved work before trying again.";
  return error instanceof ApiError
    ? error.message
    : "Connection failed. Please try again.";
}
