"use client";

import { useEffect, useState } from "react";
import { ApiError, errorMessage } from "@/lib/account";

export function useDebouncedSearch(search: string) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim().toLowerCase()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  return query;
}

export function More({
  load,
  label,
  disabled = false,
}: {
  load: () => Promise<void>;
  label: string;
  disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    setPending(true);
    setError("");
    try {
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401)
        window.location.replace("/");
      else setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="py-2 text-sm">
      <button
        type="button"
        className="w-full rounded-lg border px-3 py-2 font-medium text-copper hover:bg-muted disabled:opacity-60"
        disabled={disabled || pending}
        onClick={run}
      >
        {pending ? "Loading…" : label}
      </button>
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Skeleton({
  label,
  compact = false,
}: {
  label: string;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      className={compact ? "skeleton skeleton-small" : "skeleton"}
    >
      <span className="sr-only">{label}</span>
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}
