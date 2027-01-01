"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Check,
  Clock3,
  Copy,
  LoaderCircle,
  RefreshCw,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { apiUrl, checkHealth, type HealthCheck } from "@/lib/api";
import { cn } from "@/lib/utils";

export function StatusDashboard() {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<HealthCheck | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    checkHealth(controller.signal).then((check) => {
      if (!controller.signal.aborted) setResult(check);
    });
    return () => controller.abort();
  }, [attempt]);

  return (
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-10 sm:py-13">
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.04em] min-[360px]:text-[28px] sm:text-4xl">
          System status
        </h1>
        <Button
          className="h-10 gap-2 rounded-[10px] px-4 shadow-sm hover:bg-blue-700"
          disabled={!result}
          onClick={() => {
            setResult(null);
            setAttempt((value) => value + 1);
          }}
        >
          <RefreshCw className={cn(!result && "motion-safe:animate-spin")} />
          Refresh
        </Button>
      </div>

      <section
        role="status"
        className="relative isolate flex min-h-56 flex-col justify-center overflow-hidden rounded-2xl border border-blue-200/70 bg-[#edf5ff] px-6 py-8 sm:px-10"
      >
        <div className="flight" aria-hidden="true" />
        <div
          className={cn(
            "mb-5 grid size-11 place-items-center rounded-full text-white ring-6",
            !result
              ? "bg-primary ring-blue-200/60"
              : result.error
                ? "bg-rose-600 ring-rose-200/70"
                : "bg-emerald-500 ring-emerald-200/60",
          )}
        >
          {!result ? (
            <LoaderCircle className="motion-safe:animate-spin" />
          ) : result.error ? (
            <X />
          ) : (
            <Check strokeWidth={3} className="size-6" />
          )}
        </div>
        <h2 className="text-2xl font-semibold tracking-[-0.035em] sm:text-[30px]">
          {!result
            ? "Checking connection…"
            : result.error
              ? "Health check failed"
              : "All systems operational"}
        </h2>
        <div className="mt-2.5 flex flex-col gap-x-4 gap-y-2 text-sm text-slate-600 lg:flex-row">
          <span className="flex items-center gap-2">
            <Clock3 className="size-4" />
            {result
              ? `Last checked at ${result.checkedAt.toLocaleTimeString("en-US")}`
              : "Contacting the API…"}
          </span>
          {result?.statusCode && (
            <span className="flex items-center gap-2 lg:border-l lg:border-blue-200 lg:pl-4">
              <Activity className="size-4" />
              {result.durationMs} ms response time
            </span>
          )}
        </div>
      </section>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="rounded-2xl border bg-card p-6 shadow-xs sm:p-7">
          <h2 className="mb-1 text-xl font-semibold tracking-tight">
            Services
          </h2>
          <ul className="divide-y">
            <Service name="Frontend" framework="Next.js" status="Online" />
            <Service
              name="Backend"
              framework="FastAPI"
              status={
                !result ? "Checking" : result.error ? "Unavailable" : "Online"
              }
            />
          </ul>
        </section>
        <section className="min-w-0 rounded-2xl border bg-card p-6 shadow-xs sm:p-7">
          <h2 className="text-xl font-semibold tracking-tight">Health check</h2>
          <div className="mt-5 mb-4 flex items-center justify-between font-mono text-sm">
            <a
              href={`${apiUrl}/health`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 font-medium hover:text-primary"
            >
              <span className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-primary">
                GET
              </span>
              /health{" "}
              <ArrowUpRight className="size-3.5 text-muted-foreground" />
            </a>
            {result?.statusCode && (
              <span
                className={cn(
                  "font-medium",
                  result.error ? "text-rose-700" : "text-emerald-700",
                )}
              >
                {result.statusCode}
                {result.statusCode === 200 && " OK"}
              </span>
            )}
          </div>
          {result?.error && (
            <p className="mb-3 text-sm text-rose-700">{result.error}</p>
          )}
          {result?.body && <ResponseBody value={result.body} />}
          {!result && (
            <p className="text-sm text-muted-foreground">
              Waiting for response…
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

function Service({
  name,
  framework,
  status,
}: {
  name: string;
  framework: string;
  status: "Online" | "Checking" | "Unavailable";
}) {
  return (
    <li className="flex items-center gap-3.5 py-5 last:pb-0">
      <svg aria-hidden="true" viewBox="0 0 40 40" className="size-10 shrink-0">
        {framework === "Next.js" ? (
          <>
            <circle cx="20" cy="20" r="20" />
            <path
              d="M13 28V12l18 23M26 12v12"
              strokeWidth="2.5"
              fill="none"
              stroke="white"
            />
          </>
        ) : (
          <>
            <circle cx="20" cy="20" r="20" fill="#009688" />
            <path d="m22 5-12 17h9l-1 13 12-18h-9z" fill="white" />
          </>
        )}
      </svg>
      <div className="grow">
        <p className="font-medium">{name}</p>
        <p className="text-sm text-muted-foreground">{framework}</p>
      </div>
      <span
        className={cn(
          "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
          status === "Online" && "bg-emerald-50 text-emerald-700",
          status === "Checking" && "bg-blue-50 text-primary",
          status === "Unavailable" && "bg-rose-50 text-rose-700",
        )}
      >
        <span
          className={cn(
            "size-1.5 rounded-full bg-current",
            status === "Online" && "bg-emerald-500",
          )}
        />
        {status}
      </span>
    </li>
  );
}

function ResponseBody({ value }: { value: string }) {
  const [label, setLabel] = useState("Copy response");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed");
    }
    setTimeout(() => setLabel("Copy response"), 2000);
  }

  return (
    <div className="relative rounded-xl border bg-muted/75">
      <pre className="max-h-48 overflow-auto py-4 pr-12 pl-5 text-sm leading-6 text-slate-700">
        <code>{value}</code>
      </pre>
      <Button
        aria-label={label}
        title={label}
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 text-muted-foreground"
        onClick={copy}
      >
        {label === "Copied" ? (
          <Check />
        ) : label === "Copy failed" ? (
          <X />
        ) : (
          <Copy />
        )}
      </Button>
    </div>
  );
}
