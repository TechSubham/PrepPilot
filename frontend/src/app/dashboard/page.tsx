"use client";

import { Analyzer } from "@/components/analyzer";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  BookOpen,
  Check,
  ListChecks,
  LogOut,
  Plus,
  Trash2,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import {
  ApiError,
  errorMessage,
  request,
  type User,
  type Task,
} from "@/lib/account";

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function handleError(err: unknown) {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }

  useEffect(() => {
    let active = true;
    Promise.all([request<User>("/auth/me"), request<Task[]>("/tasks")])
      .then(([profile, items]) => {
        if (active) {
          setUser(profile);
          setTasks(items);
        }
      })
      .catch((err) => {
        if (active) handleError(err);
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

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = String(new FormData(form).get("title")).trim();
    if (!title) return;
    run(async () => {
      const task = await request<Task>("/tasks", "POST", { title });
      setTasks([task, ...tasks]);
      form.reset();
    });
  }

  const done = tasks.filter((t) => t.completed).length;
  if (!user)
    return (
      <main className="grid min-h-dvh place-content-center gap-4">
        {error || "Loading your study plan…"}
        {error && (
          <Button onClick={() => window.location.reload()}>Try again</Button>
        )}
      </main>
    );
  return (
    <>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-5 py-4">
          <Brand />
          <span className="ml-auto hidden sm:block truncate text-sm text-muted-foreground">
            {user.email}
          </span>
          <Button
            variant="outline"
            className="h-10 bg-white"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await request("/auth/logout", "POST");
                window.location.replace("/");
              })
            }
          >
            <LogOut />
            Sign out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-6 px-5 py-10">
        <section className="relative isolate overflow-hidden rounded-2xl border border-blue-200 bg-[#edf5ff] px-6 py-9 sm:px-10">
          <div className="flight" aria-hidden />
          <p className="mb-6 text-sm font-semibold text-primary">
            My dashboard
          </p>
          <h1 className="text-3xl font-semibold tracking-tight max-md:mt-16">
            Study plan
          </h1>
          <nav className="mt-3 flex flex-wrap items-center gap-4 text-sm font-semibold text-primary">
            <Link
              href="/study"
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-white hover:bg-blue-700"
            >
              <BookOpen className="size-4" /> Study assistant
            </Link>
            <Link href="/assistant" className="hover:underline">
              Assistant →
            </Link>
            <Link href="/interview" className="hover:underline">
              Mock interview →
            </Link>
            <Link href="/roadmap" className="hover:underline">
              Interview roadmap →
            </Link>
          </nav>
          <p className="mt-2 text-sm text-slate-600">
            {done} of {tasks.length} tasks completed
          </p>
          <div className="mt-4 h-2 max-w-xs overflow-hidden rounded-full bg-blue-100">
            <div
              className="h-full bg-primary transition-all"
              style={{
                width: (tasks.length ? (done / tasks.length) * 100 : 0) + "%",
              }}
            />
          </div>
        </section>
        <section className="rounded-2xl border bg-white p-5 shadow-xs sm:p-8">
          <h2 className="mb-5 text-xl font-semibold tracking-tight">
            My tasks
          </h2>
          <form onSubmit={add} className="flex gap-2">
            <input
              name="title"
              aria-label="New study task"
              placeholder="What do you want to practice?"
              required
              maxLength={160}
              disabled={busy}
              className="min-w-0 grow rounded-xl border px-3 text-sm outline-primary"
            />
            <Button
              type="submit"
              className="h-11 rounded-xl px-4"
              disabled={busy}
            >
              <Plus />
              Add task
            </Button>
          </form>
          {error && (
            <p className="mt-4 text-rose-700" role="alert">
              {error}
            </p>
          )}
          {!tasks.length ? (
            <div className="my-12 text-center text-sm text-muted-foreground">
              <ListChecks className="mx-auto mb-3 size-8 text-primary" />
              Add your first study task to get started.
            </div>
          ) : (
            <ul className="mt-5 divide-y">
              {tasks.map((task) => (
                <li key={task.id} className="flex items-center gap-3 py-3">
                  <button
                    role="checkbox"
                    aria-checked={task.completed}
                    disabled={busy}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() =>
                      run(async () => {
                        const updated = await request<Task>(
                          "/tasks/" + task.id,
                          "PATCH",
                          { completed: !task.completed },
                        );
                        setTasks(
                          tasks.map((t) => (t.id === task.id ? updated : t)),
                        );
                      })
                    }
                  >
                    <span className="grid size-5 shrink-0 place-items-center rounded-md border border-slate-300">
                      {task.completed && (
                        <Check size={16} className="text-primary" />
                      )}
                    </span>
                    <span
                      className={
                        task.completed
                          ? "break-all text-muted-foreground line-through"
                          : "break-all"
                      }
                    >
                      {task.title}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={"Delete " + task.title}
                    disabled={busy}
                    className="text-muted-foreground hover:text-rose-600"
                    onClick={() => {
                      if (window.confirm("Delete this task?"))
                        run(async () => {
                          await request("/tasks/" + task.id, "DELETE");
                          setTasks(tasks.filter((t) => t.id !== task.id));
                        });
                    }}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <Link
          className="text-sm text-muted-foreground hover:underline"
          href="/status"
        >
          System status
        </Link>
        <Analyzer />
        <Link
          href="/roadmap"
          className="flex items-center justify-between rounded-2xl border border-blue-200 bg-blue-50 p-6 text-lg font-semibold text-blue-800 hover:bg-blue-100"
        >
          Skill gaps and interview roadmap <span aria-hidden>→</span>
        </Link>
      </main>
    </>
  );
}
