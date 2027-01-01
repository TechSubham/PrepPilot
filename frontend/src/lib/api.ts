export const apiUrl = (
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export type HealthCheck = {
  checkedAt: Date;
  durationMs: number;
  statusCode?: number;
  body?: string;
  error?: string;
};

export async function checkHealth(signal: AbortSignal): Promise<HealthCheck> {
  const start = performance.now();
  let statusCode: number | undefined;
  let body: string | undefined;
  let error: string | undefined;

  try {
    const response = await fetch(`${apiUrl}/health`, {
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    statusCode = response.status;
    const data = await response.json();
    body = JSON.stringify(data, null, 2);
    if (!response.ok || data?.status !== "ok") {
      error = "The API returned an unexpected health response.";
    }
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      error = "The API response was not valid JSON.";
    } else if (cause instanceof DOMException && cause.name === "TimeoutError") {
      error = "The API did not respond within 5 seconds.";
    } else {
      error =
        "Could not reach the API. Check the server, API URL and CORS settings.";
    }
  }

  return {
    checkedAt: new Date(),
    durationMs: Math.round(performance.now() - start),
    statusCode,
    body,
    error,
  };
}
