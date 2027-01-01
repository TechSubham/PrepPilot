"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ClipboardList,
  Clock3,
  FileSearch,
  Flag,
  LoaderCircle,
} from "lucide-react";
import { Skeleton } from "@/components/feed";
import { Workspace, Meter } from "@/components/workspace-header";
import { Button } from "@/components/ui/button";
import { request, ApiError, errorMessage } from "@/lib/account";

type Skill = {
  name: string;
  matched: boolean;
  required: boolean;
  score?: number;
  priority?: "High" | "Medium" | "Low";
};
type Topic = {
  day: number;
  skill: string;
  activity: string;
  minutes: number;
  completed: boolean;
};
type Plan = {
  id: string | null;
  title: string;
  skills: Skill[];
  questions: { prompt: string; options: string[] }[];
  schedule: Topic[];
};
const panel = "panel";
const stages = [
  [
    FileSearch,
    "Match skills",
    "Compare your resume with the job requirements.",
  ],
  [
    ClipboardList,
    "Test your knowledge",
    "Answer three questions per skill to find gaps.",
  ],
  [
    CalendarDays,
    "Set your pace",
    "Choose your time budget and get a daily plan.",
  ],
] as const;
const colors = {
  High: "bg-rose-50 text-rose-700",
  Medium: "bg-amber-50 text-amber-800",
  Low: "bg-emerald-50 text-emerald-800",
};

export default function RoadmapPage() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(false);
  const [choices, setChoices] = useState<Record<number, number>>({});
  function failed(err: unknown) {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }
  useEffect(() => {
    let active = true;
    request<Plan>("/roadmap")
      .then((data) => {
        if (active) setPlan(data);
      })
      .catch((err) => {
        if (active) failed(err);
      });
    return () => {
      active = false;
    };
  }, []);

  async function update(action: string, body?: unknown, optimistic?: Plan) {
    if (!plan || busy) return;
    setBusy(true);
    if (optimistic) setPlan(optimistic);
    setError("");
    try {
      let id = plan.id;
      if (!id || action === "restart") {
        const fresh = await request<Plan>("/roadmap", "POST");
        id = fresh.id;
        setPlan(fresh);
        setChoices({});
        if (action === "restart") {
          setRemaining(false);
          return;
        }
      }
      const data = await request<Plan>(
        `/roadmap/${id}/${action}`,
        action === "progress" ? "PATCH" : "POST",
        body,
      );
      setPlan(data);
      setChoices({});
    } catch (err) {
      if (optimistic) setPlan(plan);
      failed(err);
    } finally {
      setBusy(false);
    }
  }
  const index = plan?.skills.findIndex((s) => s.score === undefined) ?? -1;
  const matched = plan?.skills.filter((s) => s.matched).length ?? 0;
  const complete = plan?.schedule.filter((t) => t.completed).length ?? 0;
  const days = new Map<number, { topic: Topic; i: number }[]>();
  plan?.schedule.forEach((topic, i) => {
    if (remaining && topic.completed) return;
    if (!days.has(topic.day)) days.set(topic.day, []);
    days.get(topic.day)!.push({ topic, i });
  });
  const stage = !plan ? 0 : index >= 0 ? 1 : !plan.schedule.length ? 2 : 3;
  return (
    <Workspace current="/roadmap" title="Roadmap">
      {!plan && !error && <Skeleton label="Loading your analyses…" />}
      {((!plan && error) || plan) && (
        <div className="space-y-5">
          <section className="route-banner enter">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <p className="section-kicker mb-3 flex items-center gap-2">
                  <Flag size={15} />
                  {plan ? "Target role" : "Personalized plan"}
                </p>
                <h2 className="display-text">
                  {plan?.title || "Plan your preparation"}
                </h2>
                {plan && (
                  <p className="panel-copy mt-2">
                    {matched} matched · {plan.skills.length - matched} missing
                    from your latest resume
                  </p>
                )}
              </div>
              {plan?.id && (
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => {
                    if (
                      confirm(
                        "Start a fresh diagnostic? This will replace your current plan on this page.",
                      )
                    )
                      update("restart");
                  }}
                >
                  Retake diagnostic
                </Button>
              )}
            </div>

            <ol className="route-steps stagger">
              {stages.map(([Icon, title, copy], i) => (
                <li
                  key={title}
                  data-done={i < stage}
                  aria-current={i === stage ? "step" : undefined}
                >
                  <span>
                    {i < stage ? <Check size={19} /> : <Icon size={19} />}
                  </span>
                  <div>
                    <h3 className="font-semibold">{title}</h3>
                    <p>{copy}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
          {!plan && (
            <section className="panel flex flex-wrap items-center justify-between gap-5">
              <div>
                <h2 className="panel-title">Resume and job analysis</h2>
                <p role="alert" className="panel-copy mt-2">
                  {error}
                </p>
              </div>
              <Link href="/dashboard#analyzer" className="action-link">
                Open analyzer <ArrowRight />
              </Link>
            </section>
          )}
          {plan && (
            <>
              {index >= 0 ? (
                <section key={plan.skills[index].name} className="panel enter">
                  <div className="mb-5">
                    <Meter
                      label="Skills assessed"
                      value={index}
                      total={plan.skills.length}
                    />
                  </div>
                  <p className="text-sm font-medium text-primary">
                    Skill {index + 1} of {plan.skills.length}
                  </p>
                  <h2 className="my-2 font-heading text-[1.75rem] font-bold leading-tight tracking-tight">
                    {plan.skills[index].name} diagnostic
                  </h2>
                  {!plan.questions.length ? (
                    <>
                      <p className="mb-5 text-sm text-muted-foreground">
                        Answer three questions per skill. Your score is the
                        percentage answered correctly. You can pause between
                        skills.
                      </p>
                      <Button disabled={busy} onClick={() => update("quiz")}>
                        {busy ? (
                          <>
                            <LoaderCircle className="animate-spin" />
                            Generating questions…
                          </>
                        ) : (
                          "Generate questions"
                        )}
                      </Button>
                    </>
                  ) : (
                    <form
                      className="stagger"
                      onSubmit={(e) => {
                        e.preventDefault();
                        update("answers", {
                          index,
                          choices: plan.questions.map((_, i) => choices[i]),
                        });
                      }}
                    >
                      {plan.questions.map((q, i) => (
                        <fieldset
                          key={i}
                          disabled={busy}
                          className="my-6 min-w-0 space-y-2"
                        >
                          <legend className="mb-3 font-medium">
                            {i + 1}. {q.prompt}
                          </legend>
                          {[...q.options, "I’m not sure"].map((option, j) => {
                            const value = j === q.options.length ? -1 : j;
                            return (
                              <label
                                key={j}
                                className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm hover:bg-background has-checked:border-copper has-checked:bg-blush"
                              >
                                <input
                                  className="mt-1 accent-primary"
                                  type="radio"
                                  name={"q" + i}
                                  required
                                  checked={choices[i] === value}
                                  onChange={() =>
                                    setChoices({ ...choices, [i]: value })
                                  }
                                />
                                {option}
                              </label>
                            );
                          })}
                        </fieldset>
                      ))}
                      <Button disabled={busy} type="submit">
                        Score answers
                      </Button>
                    </form>
                  )}
                </section>
              ) : !plan.schedule.length ? (
                <form
                  className={panel}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    update("schedule", {
                      days: Number(form.get("days")),
                      minutes: Number(form.get("minutes")),
                    });
                  }}
                >
                  <h2 className="font-heading text-[1.75rem] font-bold leading-tight tracking-tight">
                    Available preparation time
                  </h2>
                  <div className="my-5 grid gap-4 sm:grid-cols-2">
                    {[
                      ["days", "Days to prepare", 7, 1, 90],
                      ["minutes", "Minutes per day", 45, 5, 480],
                    ].map(([name, label, initial, min, max]) => (
                      <label key={name} className="text-sm font-medium">
                        {label}
                        <input
                          className="field"
                          type="number"
                          name={String(name)}
                          required
                          defaultValue={initial}
                          min={min}
                          max={max}
                        />
                      </label>
                    ))}
                  </div>
                  <Button disabled={busy} type="submit">
                    Build my roadmap
                  </Button>
                </form>
              ) : (
                <section className={panel}>
                  <h2 className="font-heading text-[1.75rem] font-bold leading-tight tracking-tight">
                    Your daily plan
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {complete} of {plan.schedule.length} topics complete
                  </p>

                  <div className="my-4">
                    <Meter
                      label="Topics completed"
                      value={complete}
                      total={plan.schedule.length}
                    />
                  </div>
                  <button
                    type="button"
                    aria-pressed={remaining}
                    className="rounded-full border px-4 py-2 text-sm font-medium aria-pressed:bg-primary aria-pressed:text-white"
                    onClick={() => setRemaining(!remaining)}
                  >
                    Unfinished only
                  </button>
                  {plan.skills.some(
                    (s) => !plan.schedule.some((t) => t.skill === s.name),
                  ) && (
                    <p className="mt-4 text-sm text-amber-800">
                      Time is limited. This plan covers the highest priority
                      skills first.
                    </p>
                  )}

                  <div className="timeline stagger">
                    {Array.from(days, ([day, entries]) => (
                      <div className="day-block" key={day}>
                        <h3>Day {day}</h3>
                        <div>
                          {entries.map(({ topic, i }) => (
                            <label key={i}>
                              <input
                                type="checkbox"
                                className="mt-1 size-4 shrink-0"
                                disabled={busy}
                                checked={topic.completed}
                                onChange={(e) =>
                                  update(
                                    "progress",
                                    { index: i, completed: e.target.checked },
                                    {
                                      ...plan,
                                      schedule: plan.schedule.map(
                                        (item, index) =>
                                          index === i
                                            ? {
                                                ...item,
                                                completed: e.target.checked,
                                              }
                                            : item,
                                      ),
                                    },
                                  )
                                }
                              />
                              <span className="grow">
                                <strong className="mb-1 block">
                                  {topic.skill}
                                </strong>
                                <span
                                  className={
                                    topic.completed
                                      ? "text-muted-foreground line-through"
                                      : ""
                                  }
                                >
                                  {topic.activity}
                                </span>
                              </span>
                              <span className="flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
                                <Clock3 size={13} />
                                {topic.minutes} min
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  {complete === plan.schedule.length && (
                    <p className="mt-5 flex gap-2 text-emerald-700">
                      <Check />
                      Plan complete
                    </p>
                  )}
                </section>
              )}

              <section className={panel}>
                <h2 className="panel-title">Skill breakdown</h2>
                <p className="panel-copy mt-1">
                  Compare job requirements with your resume and diagnostic
                  results.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-muted-foreground">
                      <tr>
                        {[
                          "Skill",
                          "Job description",
                          "Resume",
                          "Diagnostic",
                          "Priority",
                        ].map((label) => (
                          <th
                            key={label}
                            className="pb-3 pr-5 font-medium whitespace-nowrap"
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {plan.skills.map((s) => (
                        <tr key={s.name} className="border-t">
                          <th scope="row" className="py-3 pr-4 font-medium">
                            {s.name}
                          </th>
                          <td className="pr-4">
                            {s.required ? "Required" : "Preferred"}
                          </td>
                          <td
                            className={
                              s.matched ? "text-emerald-700" : "text-amber-800"
                            }
                          >
                            {s.matched ? "Matched" : "Missing"}
                          </td>
                          <td>{s.score === undefined ? "—" : s.score + "%"}</td>
                          <td>
                            {s.priority ? (
                              <span
                                className={
                                  "rounded-full px-2.5 py-1 text-xs font-medium " +
                                  colors[s.priority]
                                }
                              >
                                {s.priority}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              {error && (
                <p
                  role="alert"
                  className="sticky bottom-4 rounded-xl bg-rose-50 p-4 text-rose-800"
                >
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Workspace>
  );
}
