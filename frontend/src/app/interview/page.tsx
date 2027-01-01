"use client";
import { More, Skeleton } from "@/components/feed";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  AudioLines,
  BriefcaseBusiness,
  CodeXml,
  FileText,
  FolderGit2,
  GitBranch,
  History,
  ListFilter,
  MessageCircle,
  Minus,
  Plus,
  Users,
} from "lucide-react";
import { Workspace, Loading, Meter } from "@/components/workspace-header";
import { Button } from "@/components/ui/button";
import { request, ApiError, errorMessage, page, mergeRows } from "@/lib/account";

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

const panel = "panel";
const field = "field text-sm";
const kinds = [
  [
    "technical",
    "Technical",
    CodeXml,
    "Explain technical concepts and solve practical problems.",
  ],
  [
    "hr",
    "HR",
    Users,
    "Practice telling stories about teamwork, decisions and challenges.",
  ],
  [
    "github",
    "GitHub repository",
    GitBranch,
    "Walk through design choices in your public code.",
  ],
  [
    "project",
    "Project-based",
    FolderGit2,
    "Explain how you built a project and what you would change.",
  ],
  [
    "resume",
    "Resume-based",
    FileText,
    "Talk through skills and experience from your resume.",
  ],
  [
    "job",
    "Job description",
    BriefcaseBusiness,
    "Practice questions tailored to the job you analyzed.",
  ],
  [
    "topic",
    "Topic-specific",
    ListFilter,
    "Choose one topic for a focused round.",
  ],
] as const;
function Wave({ active = false }: { active?: boolean }) {
  return (
    <div className="sound-wave" data-active={active} aria-hidden="true">
      {[
        7, 16, 10, 23, 38, 20, 12, 24, 48, 62, 36, 28, 43, 58, 35, 16, 27, 38,
        18, 10, 23, 13, 6,
      ].map((height, i) => (
        <i key={i} style={{ height, animationDelay: -i * 0.13 + "s" }} />
      ))}
    </div>
  );
}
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
          <Meter label={label} value={values[key]} total={100} />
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
  const [offset, setOffset] = useState(0);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [kind, setKind] = useState("technical");
  const [level, setLevel] = useState("medium");
  const [count, setCount] = useState(5);
  const selected = kinds.find(([value]) => value === kind)!;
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
    page<Overview>("/interviews")
      .then((data) => {
        if (active) {
          setOverview(data.data);
          setOffset(data.next);
        }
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
        difficulty: level,
        questions: count,
        focus: form.get("focus"),
        ...(kind === "github" && {
          repository_url: form.get("repository_url"),
        }),
      }),
    );
  }

  async function leave() {
    window.history.replaceState(null, "", "/interview");
    setSession(null);
    setAnswer("");
    setError("");
    try {
      const result = await page<Overview>("/interviews");
      setOverview(result.data);
      setOffset(result.next);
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
    <Workspace
      current="/interview"
      title={session?.completed ? "Interview report" : "Mock interview"}
    >
      <div className="space-y-5">
        {error && (
          <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">
            {error}
          </p>
        )}
        {!session && !overview && !error && (
          <Skeleton label="Loading interviews…" />
        )}
        {!session && overview && (
          <div className="stagger grid items-start gap-5 md:grid-cols-[minmax(0,1.75fr)_minmax(15rem,1fr)]">
            <form onSubmit={start} className="panel space-y-5">
              <fieldset disabled={busy}>
                <legend className="panel-title mb-1">
                  Choose an interview type
                </legend>
                <p className="panel-copy mb-4">
                  Questions adapt as you answer.
                </p>
                <div className="mode-grid flex flex-wrap gap-2">
                  {kinds.map(([value, label, Icon]) => (
                    <label className="mode-option" key={value}>
                      <input
                        type="radio"
                        name="kind"
                        className="sr-only"
                        checked={kind === value}
                        value={value}
                        onChange={() => setKind(value)}
                      />
                      <Icon size={16} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-5 border-t pt-5 text-sm font-semibold">
                <label>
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
                <div className="flex flex-wrap justify-between gap-4">
                  <fieldset>
                    <legend>Starting difficulty</legend>
                    <div className="level-picker">
                      {["easy", "medium", "hard"].map((value) => (
                        <label key={value}>
                          <input
                            type="radio"
                            name="difficulty"
                            value={value}
                            className="sr-only"
                            checked={level === value}
                            onChange={() => setLevel(value)}
                          />
                          {value}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div>
                    Questions
                    <div className="count-picker">
                      <button
                        type="button"
                        aria-label="Fewer questions"
                        disabled={count <= 3}
                        onClick={() => setCount(count - 1)}
                      >
                        <Minus size={16} />
                      </button>
                      <output
                        key={count}
                        className="enter"
                        aria-label="Number of questions"
                      >
                        {count}
                      </output>
                      <button
                        type="button"
                        aria-label="More questions"
                        disabled={count >= 10}
                        onClick={() => setCount(count + 1)}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              {kind === "github" && (
                <label className="enter block text-sm font-medium">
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
                    PrepPilot saves selected code excerpts with this interview
                    and sends them to Groq for questions and grading. Choose a
                    public project you can share and check it for secrets first.
                  </span>
                </label>
              )}
              <label className="block text-sm font-semibold">
                {kind === "topic"
                  ? "Topic"
                  : kind === "project"
                    ? "About your project (optional if your resume lists projects)"
                    : "Focus areas (optional)"}
                <textarea
                  className={field}
                  name="focus"
                  placeholder={
                    kind === "topic"
                      ? "e.g. Database indexing"
                      : kind === "project"
                        ? "What did you build?"
                        : "e.g. APIs, caching and system design"
                  }
                  maxLength={600}
                  required={kind === "topic"}
                  rows={2}
                />
              </label>
              {((kind === "resume" && !overview.has_resume) ||
                (kind === "job" && !overview.has_job)) && (
                <p className="mb-4 text-sm text-amber-800">
                  <Link href="/dashboard#analyzer" className="underline">
                    Analyze your {kind === "job" ? "job description" : "resume"}
                  </Link>{" "}
                  first to use this interview type.
                </p>
              )}

              <Button type="submit" className="min-h-12 w-full" disabled={busy}>
                {busy ? (
                  "Preparing interview…"
                ) : (
                  <>
                    Start interview <ArrowRight />
                  </>
                )}
              </Button>
            </form>
            <div className="min-w-0 space-y-5">
              <section className="session-preview">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-widest uppercase text-gold">
                  <AudioLines size={17} /> Session preview
                </div>
                <Wave active={busy} />
                <div key={kind} className="enter">
                  <h2 className="font-heading text-3xl font-bold tracking-tight">
                    {selected[1]}
                  </h2>
                  <p className="mt-1 text-sm leading-6 text-[#e6d8cf]">
                    {selected[3]}
                  </p>
                </div>
                <div className="mt-5 flex flex-wrap gap-2 border-t border-white/20 pt-4 text-sm">
                  <span className="capitalize">{level}</span> ·{" "}
                  <span>{count} questions</span>
                </div>
              </section>
              {unfinished && (
                <section className="rounded-2xl border border-input bg-blush p-5">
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
              {overview.history.length > 0 ? (
                <section className={panel}>
                  <h2 className="panel-title mb-2">Past interviews</h2>
                  <ul className="max-h-80 divide-y overflow-y-auto">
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
                  {!!offset && (
                    <More
                      disabled={busy}
                      label="Load older interviews"
                      load={async () => {
                        const result = await page<Overview>(
                          "/interviews",
                          offset,
                        );
                        setOverview((prev) =>
                          prev
                            ? {
                                ...prev,
                                history: mergeRows(
                                  prev.history,
                                  result.data.history,
                                ),
                              }
                            : prev,
                        );
                        setOffset(result.next);
                      }}
                    />
                  )}
                </section>
              ) : (
                <div className="panel">
                  <History size={20} className="mb-3 text-copper" />
                  <h2 className="panel-title">Past interviews</h2>
                  <p className="panel-copy mt-2">
                    Revisit your feedback or resume a paused session here.
                  </p>
                </div>
              )}
            </div>
          </div>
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
                  {Object.keys(session.source.files).length} source files at
                  commit <code>{session.source.commit.slice(0, 7)}</code>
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
            <Meter
              label="Questions answered"
              value={answered.length}
              total={session.total}
            />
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

        {session && (
          <div className="grid items-start gap-5 min-[1160px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            {current && (
              <form
                key={current.id}
                className={panel + " enter"}
                onSubmit={(e) => {
                  e.preventDefault();
                  send(false);
                }}
              >
                <p className="section-kicker text-copper">
                  Question {session.turns.length} of {session.total} ·{" "}
                  {current.topic}
                </p>
                <p className="panel-copy mt-2">{reasons[current.strategy]}</p>
                <label className="mt-4 block text-xl font-semibold leading-snug">
                  {current.question}
                  <textarea
                    className={field + " mt-5 leading-relaxed"}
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
                      request<Session>(
                        `/interviews/${session.id}/resume`,
                        "POST",
                      ),
                    )
                  }
                >
                  Continue interview
                </Button>
              </section>
            )}

            {current && !previous && (
              <section className="session-preview">
                <MessageCircle className="text-gold" />
                <Wave active={busy} />
                <h3 className="panel-title">Think out loud</h3>
                <p className="mt-2 text-sm leading-6 text-white/80">
                  Explain your reasoning, then give a specific example. Your
                  feedback will appear here.
                </p>
              </section>
            )}
            {previous && (
              <section className={panel + " enter"} key={previous.id}>
                <h3 className="panel-title">
                  Last answer: {previous.score}/100
                </h3>
                <Feedback turn={previous} />
              </section>
            )}

            {session?.report && (
              <>
                <section className={panel}>
                  <p className="section-kicker">Overall score</p>
                  <h3 className="display-text my-3">
                    {session.report.overall}
                    <span className="text-2xl text-muted-foreground">
                      {" "}
                      / 100
                    </span>
                  </h3>
                  <p className="mt-2 text-sm">{session.report.summary}</p>
                  <Scores values={session.report.rubric} />
                  <h4 className="text-sm font-semibold">Topics</h4>
                  <ul className="mt-2 divide-y text-sm">
                    {session.report.topics.map((t) => (
                      <li
                        key={t.topic}
                        className="flex justify-between gap-3 py-2"
                      >
                        <span>
                          {t.topic}
                          {session.report!.weak_topics.includes(t.topic) && (
                            <span className="ml-2 text-rose-700">
                              Needs work
                            </span>
                          )}
                        </span>
                        <span>{t.score}</span>
                      </li>
                    ))}
                  </ul>
                  <List title="Strengths" items={session.report.strengths} />
                  <List
                    title="What to improve"
                    items={session.report.improvements}
                  />
                </section>
                <section className={panel}>
                  <h3 className="mb-2 text-lg font-semibold">
                    Question review
                  </h3>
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
          </div>
        )}
        {busy && (
          <div className="sticky bottom-4 z-10 mx-auto w-fit rounded-full border bg-card px-5 shadow-lg">
            <Loading>
              {!session && kind === "github"
                ? "Reading repository…"
                : "Preparing your session…"}
            </Loading>
          </div>
        )}
      </div>
    </Workspace>
  );
}
