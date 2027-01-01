"use client";

import { useEffect, useState } from "react";
import { Analyzer } from "@/components/analyzer";
import { Skeleton } from "@/components/feed";
import { ProgressDashboard } from "@/components/progress";
import { Button } from "@/components/ui/button";
import { Workspace } from "@/components/workspace-header";
import { ApiError, errorMessage, request, type User } from "@/lib/account";

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    request<User>("/auth/me")
      .then((profile) => {
        if (active) setUser(profile);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401)
          window.location.replace("/");
        else setError(errorMessage(err));
      });
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pageshow", restore);
    return () => {
      active = false;
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  return (
    <Workspace current="/dashboard" title="Dashboard">
      {error ? (
        <div className="panel" role="alert">
          {error}{" "}
          <Button onClick={() => window.location.reload()}>Try again</Button>
        </div>
      ) : user ? (
        <div className="space-y-5">
          <ProgressDashboard />
          <Analyzer />
        </div>
      ) : (
        <Skeleton label="Loading your study plan…" />
      )}
    </Workspace>
  );
}
