"use client";
import { More, Skeleton } from "@/components/feed";

import { ProgressDashboard } from "@/components/progress";
import { Analyzer } from "@/components/analyzer";

import { useEffect, useState, type FormEvent } from "react";
import { Check, ListChecks, Plus, Trash2 } from "lucide-react";
import { Workspace } from "@/components/workspace-header";
import { Button } from "@/components/ui/button";
import {
  ApiError,
  errorMessage,
  request,
  page,
  mergeRows,
  type User,
  type Task,
} from "@/lib/account";

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [more, setMore] = useState(false);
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
    Promise.all([request<User>("/auth/me"), page<Task[]>("/tasks")])
      .then(([profile, items]) => {
        if (active) {
          setUser(profile);
          setTasks(items.data);
          setMore(!!items.next);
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
    const before = tasks;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setTasks(before);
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
      <Workspace current="/dashboard" title="Dashboard">
        {error ? (
          <div className="panel" role="alert">
            {error}{" "}
            <Button onClick={() => window.location.reload()}>Try again</Button>
          </div>
        ) : (
          <Skeleton label="Loading your study plan…" />
        )}
      </Workspace>
    );
  return (
    <Workspace current="/dashboard" title="Dashboard" email={user.email}>
      <div className="space-y-5">
        <ProgressDashboard />
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <section id="tasks" className="panel scroll-mt-5">
            <h2 className="panel-title">My tasks</h2>
            <p className="mb-5 mt-1 text-sm text-muted-foreground">
              {done} of {tasks.length} tasks completed
              {more ? " on this page" : ""}
            </p>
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
            {!tasks.length && !more ? (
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
                          setTasks(
                            tasks.map((t) =>
                              t.id === task.id
                                ? { ...t, completed: !task.completed }
                                : t,
                            ),
                          );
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
                      <span className="grid size-5 shrink-0 place-items-center rounded-full border border-input has-[svg]:bg-[var(--green)]">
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
                            setTasks(tasks.filter((t) => t.id !== task.id));
                            await request("/tasks/" + task.id, "DELETE");
                          });
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {more && (
              <More
                disabled={busy}
                label="Load more tasks"
                load={() =>
                  run(async () => {
                    const result = await page<Task[]>("/tasks", tasks.length);
                    setTasks(mergeRows(tasks, result.data));
                    setMore(!!result.next);
                  })
                }
              />
            )}
          </section>
          <Analyzer />
        </div>
      </div>
    </Workspace>
  );
}
