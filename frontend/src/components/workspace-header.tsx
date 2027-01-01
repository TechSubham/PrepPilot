"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  FileSearch,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessagesSquare,
  Route,
  Sparkles,
  X,
} from "lucide-react";
import { Brand } from "./brand";
import { errorMessage, request } from "@/lib/account";

const sections = [
  ["/dashboard", "Dashboard", LayoutDashboard],
  ["/interview", "Mock interview", MessagesSquare],
  ["/study", "Study", BookOpen],
  ["/roadmap", "Roadmap", Route],
  ["/assistant", "Assistant", Sparkles],
] as const;
const shortcuts = [
  ["history", "Interview history", History],
  ["tasks", "My tasks", ClipboardCheck],
  ["analyzer", "Resume & job", FileSearch],
] as const;

type WorkspaceProps = {
  current: (typeof sections)[number][0];
  title: string;
  email?: string;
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

export function Workspace({ current, title, email, children }: WorkspaceProps) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  async function logout() {
    setLeaving(true);
    setError("");
    try {
      await request("/auth/logout", "POST");
      window.location.replace("/");
    } catch (err) {
      setLeaving(false);
      setError(errorMessage(err));
    }
  }
  return (
    <div className="workspace">
      <header
        className="rail"
        onKeyDown={(e) => {
          if (open && e.key === "Escape") {
            setOpen(false);
            toggle.current?.focus();
          }
        }}
      >
        <div className="rail-top">
          <Brand href="/dashboard" />
          <button
            ref={toggle}
            className="rail-toggle"
            type="button"
            onClick={() => setOpen(!open)}
            aria-label={open ? "Close navigation" : "Open navigation"}
            aria-controls="workspace-links"
            aria-expanded={open}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
        <nav id="workspace-links" aria-label="Workspace" data-open={open}>
          <p className="section-kicker">Workspace</p>
          {sections.map(([href, label, Icon]) => (
            <Link
              key={href}
              href={href}
              aria-current={href === current ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              <Icon />
              {label}
            </Link>
          ))}
          <p className="section-kicker">Quick links</p>
          {shortcuts.map(([id, label, Icon]) => (
            <Link
              key={id}
              href={"/dashboard#" + id}
              onClick={() => setOpen(false)}
            >
              <Icon />
              {label}
            </Link>
          ))}
          <div className="grow" />
          <Link href="/status">
            <Activity />
            System status
          </Link>
          <div className="mt-2 flex items-center gap-2 border-t pt-4">
            {email && (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary font-semibold text-copper uppercase">
                  {email[0]}
                </span>
                <span title={email} className="truncate text-sm">
                  {email}
                </span>
              </div>
            )}
            <button
              type="button"
              disabled={leaving}
              onClick={logout}
              className="flex items-center gap-2 rounded-lg p-2 text-sm hover:bg-blush"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={17} />
              {!email && "Sign out"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </nav>
      </header>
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
