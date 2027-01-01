"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import type { sections } from "./glass-dock";

type WorkspaceProps = {
  current: (typeof sections)[number][0];
  title: string;
  children: ReactNode;
};

function Today() {
  const [date, setDate] = useState("");
  useEffect(() => {
    function update() {
      setDate(
        new Date().toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        }),
      );
    }
    update();
    const interval = setInterval(update, 60000);
    return () => clearInterval(interval);
  }, []);
  return (
    date && (
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <CalendarDays size={16} />
        {date}
      </span>
    )
  );
}

export function Workspace({ current, title, children }: WorkspaceProps) {
  return (
    <div className="workspace" data-page={current}>
      <main className="desk">
        <div className="desk-title">
          <h1>{title}</h1>
          <Today />
        </div>
        {children}
      </main>
    </div>
  );
}

export function Meter({
  value,
  total,
  label,
}: {
  value: number;
  total: number;
  label: string;
}) {
  return (
    <div
      className="meter"
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={total}
    >
      <span style={{ width: (total ? (100 * value) / total : 0) + "%" }} />
    </div>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="loading-line">
      <span aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {children}
    </div>
  );
}
