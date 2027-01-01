"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { request, ApiError, errorMessage } from "@/lib/account";

type Rubric = {
  technical_correctness: number;
  completeness: number;
  practical_understanding: number;
  clarity: number;
};
type Turn = {
  id: string;
  question: string;
  topic: string;
  difficulty: string;
  strategy: string;
  answer: string | null;
  score: number | null;
  performance: "strong" | "average" | "weak" | null;
  grade:
    | (Rubric & {
        feedback: string;
        strengths: string[];
        missing: string[];
        ideal_answer: string;
      })
    | null;
};
type Session = {
  source: {
    repository: string;
    commit: string;
    files: Record<string, number>;
  } | null;
  id: string;
  title: string;
  total: number;
  completed: boolean;
  turns: Turn[];
  stalled: boolean;
  draft: string | null;
  report: {
    overall: number;
    answered: number;
    rubric: Rubric;
    topics: { topic: string; score: number }[];
    weak_topics: string[];
    summary: string;
    strengths: string[];
    improvements: string[];
  } | null;
};
type Overview = {
  role: string;
  has_resume: boolean;
  has_job: boolean;
  history: {
    id: string;
    title: string;
    created_at: string;
    overall: number | null;
    completed: boolean;
    total: number;
    answered: number;
  }[];
};

const panel = "rounded-2xl border bg-white p-5 shadow-xs sm:p-7";
const field = "mt-2 block w-full rounded-lg border bg-white p-3 text-sm";
const kinds = [
  ["technical", "Technical"],
  ["hr", "HR"],
  ["github", "GitHub repository"],
  ["project", "Project-based"],
  ["resume", "Resume-based"],
  ["job", "Job description-based"],
  ["topic", "Topic-specific"],
];
const rubric: [keyof Rubric, string, number][] = [
  ["technical_correctness", "Technical correctness", 40],
  ["completeness", "Completeness", 25],
  ["practical_understanding", "Practical understanding", 20],
  ["clarity", "Clarity", 15],
];
const tones = {
  strong: "border-emerald-300 bg-emerald-50 text-emerald-800",
  average: "border-amber-300 bg-amber-50 text-amber-800",
  weak: "border-rose-300 bg-rose-50 text-rose-700",
};
// Browser storage can be unavailable, so every access is guarded.
function saveDraft(id: string, text: string) {
  try {
    if (text) localStorage.setItem("draft:" + id, text);
    else localStorage.removeItem("draft:" + id);
  } catch {}
}
function loadDraft(session: Session) {
  const last = session.turns.at(-1);
  if (!last || last.score !== null) return "";
  try {
    return localStorage.getItem("draft:" + last.id) ?? session.draft ?? "";
  } catch {
    return session.draft ?? "";
  }
}

const reasons: Record<string, string> = {
  opening: "Opening question",
  advance: "Harder question after a strong answer",
  follow_up: "Follow-up on your last answer",
  fundamental: "Back to fundamentals",
  switch: "New topic",
};

function Scores({ values }: { values: Rubric }) {
  return (
    <dl className="my-4 space-y-3 text-sm">
      {rubric.map(([key, label, weight]) => (
        <div key={key}>
          <div className="flex justify-between gap-3">
            <dt>
              {label} <span className="text-muted-foreground">({weight}%)</span>
            </dt>
            <dd className="font-medium">{values[key]}</dd>
          </div>
          <progress
            className="h-2 w-full accent-primary"
            value={values[key]}
            max={100}
            aria-label={label}
          />
        </div>
      ))}
    </dl>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-4 text-sm">
      <h4 className="font-semibold">{title}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function Feedback({ turn }: { turn: Turn }) {
  if (!turn.grade) return null;
  return (
    <>
      <Scores values={turn.grade} />
      <p className="text-sm">{turn.grade.feedback}</p>
      <List title="What worked" items={turn.grade.strengths} />
      <List title="What was missing" items={turn.grade.missing} />
      {turn.grade.ideal_answer && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium text-primary">
            Show a strong answer
          </summary>
          <p className="mt-2 whitespace-pre-wrap">{turn.grade.ideal_answer}</p>
        </details>
      )}
    </>
  );
}

export default function InterviewPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [kind, setKind] = useState("technical");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const failed = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }, []);

  const show = useCallback((data: Session) => {
    setSession(data);
    setAnswer(loadDraft(data));
  }, []);

  useEffect(() => {
    let active = true;
    const id = new URLSearchParams(window.location.search).get("id");
    if (id)
      request<Session>(`/interviews/${encodeURIComponent(id)}`)
        .then((data) => {
          if (active) show(data);
        })
        .catch((err) => {
          if (active) failed(err);
        });
    request<Overview>("/interviews")
      .then((data) => {
        if (active) setOverview(data);
      })
      .catch((err) => {
        if (active) failed(err);
      });
    return () => {
      active = false;
    };
  }, [failed, show]);

  async function run(action: () => Promise<Session>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      show(await action());
    } catch (err) {
      failed(err);
      // Part of the step may have been saved, so show what the server has.
      if (session)
        await request<Session>(`/interviews/${session.id}`)
          .then(show)
          .catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(() =>
      request<Session>("/interviews", "POST", {
        kind,
        role: form.get("role"),
        difficulty: form.get("difficulty"),
        questions: Number(form.get("questions")),
        focus: form.get("focus"),
        ...(kind === "github" && { repository_url: form.get("repository_url") }),
      }),
    );
  }

  async function leave() {
    setSession(null);
    setAnswer("");
    setError("");
    try {
      setOverview(await request<Overview>("/interviews"));
    } catch (err) {
      failed(err);
    }
  }

  const current =
    session && !session.completed && !session.stalled
      ? session.turns.at(-1)
      : undefined;
  const answered = session?.turns.filter((t) => t.score !== null) ?? [];
  const previous = session?.completed ? undefined : answered.at(-1);
  const unfinished = overview?.history.find((item) => !item.completed);

  function send(skip: boolean) {
    if (!session || !current) return;
    run(() =>
      request<Session>(`/interviews/${session.id}/answers`, "POST", {
        question_id: current.id,
        answer: skip ? "" : answer,
        skip,
      }),
    );
  }

  return (
    <>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
          <Brand />
          <Link
            className="flex items-center gap-2 text-sm text-primary"
            href="/dashboard"
          >
            <ArrowLeft size={16} />
            Dashboard
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-5 py-9">
        <h1 className="text-3xl font-semibold tracking-tight">
          Mock interview
        </h1>
        {error && (
          <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">
            {error}
          </p>
        )}
        {busy && (
          <p role="status" className="flex items-center gap-2 text-sm">
            <LoaderCircle className="size-4 animate-spin" />
            The interviewer is thinking…
          </p>
        )}

        {!session && !overview && !error && <p>Loading…</p>}
        {!session && overview && (
          <>
            {unfinished && (
              <section className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
                <h2 className="font-semibold">{unfinished.title}</h2>
                <p className="mb-3 text-sm text-muted-foreground">
                  Paused after {unfinished.answered} of {unfinished.total}{" "}
                  questions.
                </p>
                <Button
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      request<Session>(`/interviews/${unfinished.id}`),
                    )
                  }
                >
                  Resume interview
                </Button>
              </section>
            )}
            <form onSubmit={start} className={panel}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium">
                  Interview type
                  <select
                    className={field}
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    {kinds.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Job role
                  <input
                    className={field}
                    name="role"
                    required
                    minLength={2}
                    maxLength={120}
                    defaultValue={overview.role}
                    placeholder="Backend engineer"
                  />
                </label>
                <label className="text-sm font-medium">
                  Starting difficulty
                  <select
                    className={field}
                    name="difficulty"
                    defaultValue="medium"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Number of questions
                  <input
                    className={field}
                    type="number"
                    name="questions"
                    required
                    min={3}
                    max={10}
                    defaultValue={5}
                  />
                </label>
              </div>
              {kind === "github" && (
                <label className="mt-4 block text-sm font-medium">
                  Public GitHub repository URL
                  <input
                    className={field}
                    name="repository_url"
                    type="url"
                    required
                    maxLength={200}
                    placeholder="https://github.com/owner/repository"
                  />
                  <span className="mt-2 block font-normal text-muted-foreground">
                    PrepPilot saves selected code excerpts with this interview and
                    sends them to Groq for questions and grading. Choose a public
                    project you can share and check it for secrets first.
                  </span>
                </label>
              )}
              <label className="my-4 block text-sm font-medium">
                {kind === "topic"
                  ? "Topic"
                  : kind === "project"
                    ? "About your project (optional if your resume lists projects)"
                    : "Focus areas (optional)"}
                <textarea
                  className={field}
                  name="focus"
                  maxLength={600}
                  required={kind === "topic"}
                  rows={2}
                />
              </label>
              {((kind === "resume" && !overview.has_resume) ||
                (kind === "job" && !overview.has_job)) && (
                <p className="mb-4 text-sm text-amber-800">
                  <Link href="/dashboard" className="underline">
                    Analyze your {kind === "job" ? "job description" : "resume"}
                  </Link>{" "}
                  first to use this interview type.
                </p>
              )}
              <Button type="submit" disabled={busy}>
                {busy && kind === "github" ? "Reading code and preparing a question…" : "Start interview"}
              </Button>
            </form>
            {overview.history.length > 0 && (
              <section className={panel}>
                <h2 className="mb-3 text-xl font-semibold">Past interviews</h2>
                <ul className="divide-y">
                  {overview.history.map((item) => (
                    <li key={item.id}>
                      <button
                        className="flex w-full items-center justify-between gap-4 py-3 text-left text-sm"
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            request<Session>(`/interviews/${item.id}`),
                          )
                        }
                      >
                        <span>
                          <span className="block font-medium">
                            {item.title}
                          </span>
                          <span className="text-muted-foreground">
                            {new Date(item.created_at).toLocaleDateString()}
                          </span>
                        </span>
                        <span className="whitespace-nowrap text-primary">
                          {item.completed ? `${item.overall}/100` : "Resume"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {session && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold">{session.title}</h2>
              <Button variant="outline" disabled={busy} onClick={leave}>
                {session.completed ? "All interviews" : "Pause and exit"}
              </Button>
            </div>
            {session.source && (
              <details className="rounded-xl border bg-white px-4 py-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  {Object.keys(session.source.files).length} source files at commit{" "}
                  <code>{session.source.commit.slice(0, 7)}</code>
                </summary>
                <ul className="mt-2 space-y-1">
                  {Object.entries(session.source.files).map(([path, line]) => (
                    <li key={path}>
                      <a
                        className="break-all text-primary underline underline-offset-2"
                        href={`https://github.com/${session.source!.repository}/blob/${session.source!.commit}/${path.split("/").map(encodeURIComponent).join("/")}#L${line}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {path}
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {/* The adaptive path: each step shows its level and result. */}
            <ol className="flex flex-wrap gap-2" aria-label="Interview path">
              {session.turns.map((turn, i) => (
                <li
                  key={turn.id}
                  className={`rounded-lg border px-3 py-2 text-xs ${turn.performance ? tones[turn.performance] : "border-primary bg-white"}`}
                >
                  <span className="block font-semibold">
                    Q{i + 1} {turn.difficulty}
                  </span>
                  {turn.score === null
                    ? session.completed
                      ? "Unanswered"
                      : "Now"
                    : `${turn.score}, ${turn.performance}`}
                </li>
              ))}
            </ol>
          </>
        )}

        {session && current && (
          <form
            className={panel}
            onSubmit={(e) => {
              e.preventDefault();
              send(false);
            }}
          >
            <p className="text-sm text-muted-foreground">
              Question {session.turns.length} of {session.total}.{" "}
              {reasons[current.strategy]}. Topic: {current.topic}
            </p>
            <label className="mt-3 block text-lg font-semibold">
              {current.question}
              <textarea
                className={field + " font-normal"}
                value={answer}
                onChange={(e) => {
                  setAnswer(e.target.value);
                  saveDraft(current.id, e.target.value);
                }}
                disabled={busy}
                required
                maxLength={6000}
                rows={8}
                placeholder="Answer as you would out loud. Include an example."
              />
            </label>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button type="submit" disabled={busy || !answer.trim()}>
                Submit answer
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => send(true)}
              >
                Skip question
              </Button>
              {answered.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      request<Session>(
                        `/interviews/${session.id}/finish`,
                        "POST",
                      ),
                    )
                  }
                >
                  End and get report
                </Button>
              )}
            </div>
          </form>
        )}

        {session?.stalled && (
          <section className={panel}>
            <p className="mb-4 text-sm">
              Your answer is saved, but the next step did not finish.
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                run(() =>
                  request<Session>(`/interviews/${session.id}/resume`, "POST"),
                )
              }
            >
              Continue interview
            </Button>
          </section>
        )}

        {previous && (
          <section className={panel}>
            <h3 className="text-lg font-semibold">
              Last answer: {previous.score}/100
            </h3>
            <Feedback turn={previous} />
          </section>
        )}

        {session?.report && (
          <>
            <section className={panel}>
              <h3 className="text-2xl font-semibold">
                Overall score: {session.report.overall}/100
              </h3>
              <p className="mt-2 text-sm">{session.report.summary}</p>
              <Scores values={session.report.rubric} />
              <h4 className="text-sm font-semibold">Topics</h4>
              <ul className="mt-2 divide-y text-sm">
                {session.report.topics.map((t) => (
                  <li key={t.topic} className="flex justify-between gap-3 py-2">
                    <span>
                      {t.topic}
                      {session.report!.weak_topics.includes(t.topic) && (
                        <span className="ml-2 text-rose-700">Needs work</span>
                      )}
                    </span>
                    <span>{t.score}</span>
                  </li>
                ))}
              </ul>
              <List title="Strengths" items={session.report.strengths} />
              <List title="What to improve" items={session.report.improvements} />
            </section>
            <section className={panel}>
              <h3 className="mb-2 text-lg font-semibold">Question review</h3>
              {answered.map((turn) => (
                <details key={turn.id} className="border-b py-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    {turn.question} ({turn.score}/100)
                  </summary>
                  <p className="mt-3 whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm">
                    {turn.answer || "Skipped"}
                  </p>
                  <Feedback turn={turn} />
                </details>
              ))}
            </section>
          </>
        )}
      </main>
    </>
  );
}
