import { Brand } from "@/components/brand";
import { ArrowUpRight, BookOpen, Monitor } from "lucide-react";

import { StatusDashboard } from "@/components/status-dashboard";
import { apiUrl } from "@/lib/api";

export default function Home() {
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(apiUrl);

  return (
    <>
      <header className="border-b bg-card">
        <div className="mx-auto flex h-18 max-w-6xl items-center justify-between px-5 sm:px-10">
          <Brand />
          <nav className="flex items-center gap-5 text-sm font-medium text-muted-foreground">
            {local && (
              <span className="hidden items-center gap-2 border-r pr-5 sm:flex">
                <Monitor className="size-4" /> Local development
              </span>
            )}
            <a
              href={`${apiUrl}/docs`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 text-foreground hover:text-primary"
            >
              <BookOpen className="size-4" />
              API docs
              <ArrowUpRight className="size-4 text-muted-foreground" />
            </a>
          </nav>
        </div>
      </header>
      <StatusDashboard />
    </>
  );
}
