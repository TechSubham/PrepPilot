export type User = { id: string; email: string };
export type Task = { id: string; title: string; completed: boolean };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetch("/api" + path, {
    method,
    cache: "no-store",
    headers: {
      "X-PrepPilot": "1",
      ...(multipart ? {} : { "Content-Type": "application/json" }),
    },
    body: multipart ? body : body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new ApiError(
      response.status,
      data?.detail ?? "Cannot reach the server. Please try again.",
    );
  }
  return data;
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "Connection failed. Please try again.";
}
