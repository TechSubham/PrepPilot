"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BookOpenCheck,
  CalendarDays,
  CirclePlay,
  Film,
  Sparkles,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { request, errorMessage } from "@/lib/account";

type Point = { at: string; score: number };
type Skill = {
  topic: string;
  previous: number | null;
  current: number;
  weak: boolean;
  trend: Point[];
};
type Block = {
  index: number;
  skill: string;
  activity: string;
  minutes: number;
  completed: boolean;
};
type Progress = {
  overall: number | null;
  trend: Point[];
  skills: Skill[];
  history: { id: string; title: string; at: string; score: number | null }[];
  today: { id: string; day: number; days: number; tasks: Block[] } | null;
};
type Notes = {
  generated: boolean;
  reels: { title: string; url: string }[];
  takeaway: string;
  review: string[];
  exercise: string;
};

const panel = "min-w-0 rounded-2xl border bg-white p-5 shadow-xs sm:p-6";
const heading = "text-lg font-semibold tracking-tight";
const sub = "text-sm leading-6 text-muted-foreground";
const link = "text-sm font-semibold text-primary hover:underline";
const picker =
  "min-w-0 max-w-full rounded-lg border bg-white px-3 py-2 text-sm";
const date = (at: string) =>
  new Date(at).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

function Change({ skill }: { skill: Skill }) {
  if (skill.previous === null)
    return <span className="text-muted-foreground">New</span>;
  const diff = skill.current - skill.previous;
  return (
    <span
      className={
        diff > 0
          ? "text-emerald-700"
          : diff < 0
            ? "text-rose-700"
            : "text-muted-foreground"
      }
    >
      {diff > 0 && "+"}
      {diff} pp
    </span>
  );
}

function Performance({ data }: { data: Progress }) {
  const [topic, setTopic] = useState("");
  const skill = data.skills.find((s) => s.topic === topic);
  const points = skill?.trend ?? data.trend;
  return (
    <section className={panel + " lg:col-span-2"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={heading}>
            {skill ? "Topic performance" : "Overall preparation"}
          </h2>
          <div className="my-2 flex items-baseline gap-3">
            <strong className="text-4xl font-semibold tracking-tight tabular-nums">
              {data.overall === null
                ? "—"
                : (skill?.current ?? data.overall) + "%"}
            </strong>
            {skill && <Change skill={skill} />}
          </div>
        </div>
        {data.skills.length > 0 && (
          <select
            aria-label="Graph topic"
            className={picker + " sm:max-w-56"}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          >
            <option value="">All topics</option>
            {data.skills.map((s) => (
              <option key={s.topic}>{s.topic}</option>
            ))}
          </select>
        )}
      </div>
      {!points.length ? (
        <div className="mt-4 rounded-xl bg-blue-50 p-5">
          <p className="font-semibold">Set your starting score</p>
          <p className={sub + " mb-4"}>
            Finish a mock interview or take a roadmap quiz to see your progress
            and unlock revision notes.
          </p>
          <Link className={link} href="/interview">
            Start a mock interview →
          </Link>
        </div>
      ) : (
        <>
          <p className={sub}>
            {skill
              ? "Scores in assessment order"
              : "Average of your latest scores across " +
                data.skills.length +
                (data.skills.length === 1 ? " topic" : " topics")}
          </p>
          <div className="mt-5 h-48" aria-label="Score history by assessment">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart
                data={points}
                margin={{ right: 18, top: 8, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="scoreFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#285dee" stopOpacity={0.24} />
                    <stop
                      offset="100%"
                      stopColor="#285dee"
                      stopOpacity={0.01}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  stroke="#e1e7f0"
                  strokeDasharray="4 4"
                />
                <XAxis
                  dataKey="at"
                  tickFormatter={date}
                  tickMargin={9}
                  minTickGap={24}
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  width={42}
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  unit="%"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  labelFormatter={(label) =>
                    new Date(String(label)).toLocaleString()
                  }
                />
                <Area
                  type="linear"
                  name="Score"
                  unit="%"
                  dataKey="score"
                  stroke="#285dee"
                  strokeWidth={2.5}
                  fill="url(#scoreFill)"
                  dot={points.length < 25 ? { r: 4, fill: "white" } : false}
                  activeDot={{ r: 6 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          {points.length === 1 && (
            <p className={sub}>
              One score recorded. Your next assessment will show the change.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Today({ plan }: { plan: Progress["today"] }) {
  const [tasks, setTasks] = useState(plan?.tasks ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = tasks.filter((t) => t.completed).length;
  async function toggle(task: Block) {
    if (!plan || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await request<{ schedule: Block[] }>(
        "/roadmap/" + plan.id + "/progress",
        "PATCH",
        { index: task.index, completed: !task.completed },
      );
      setTasks(
        tasks.map((t) => ({
          ...t,
          completed: updated.schedule[t.index].completed,
        })),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={panel}>
      <h2 className={heading + " flex items-center gap-2"}>
        <CalendarDays size={19} className="text-primary" />
        Today’s roadmap
      </h2>
      {plan && tasks.length ? (
        <>
          <p className={sub + " my-2"}>
            Day {plan.day} of {plan.days} · {done}/{tasks.length} done
          </p>
          <div className="max-h-60 divide-y overflow-y-auto">
            {tasks.map((task) => (
              <label
                key={task.index}
                className="flex cursor-pointer items-start gap-3 py-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={task.completed}
                  disabled={busy}
                  onChange={() => toggle(task)}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                />
                <span
                  className={
                    task.completed ? "text-muted-foreground line-through" : ""
                  }
                >
                  <strong className="font-semibold">
                    {task.skill} · {task.minutes} min
                  </strong>
                  <span className="mt-1 block text-muted-foreground">
                    {task.activity}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </>
      ) : (
        <p className={sub + " my-4"}>
          {plan
            ? "Your schedule has ended. Review unfinished tasks or start a new plan."
            : "Build a roadmap from your resume and target role to see daily practice here."}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      <Link href="/roadmap" className={link + " mt-3 inline-block"}>
        Open roadmap →
      </Link>
    </section>
  );
}

const videos: [RegExp, string, string, string?][] = [
  [
    /\b(dbms|indexing|database indexes|database management systems?)\b/i,
    "Database indexing",
    "6ZquiVH8AGU",
    "Mx5V24Ook5s",
  ],
  [
    /\b(os|operating systems?|threads?|processes)\b/i,
    "Processes and threads",
    "ITc09gOrqZk",
    "mCokIIcI8go",
  ],
  [/\brag\b/i, "Retrieval-augmented generation", "T-D1OfcDW1M", "vPGCvyRWv18"],
  [
    /\bmcp\b/i,
    "Connecting agents to tools with MCP",
    "eur8dUO9mvE",
    "iiZCQDOOgzk",
  ],
  [/langgraph/i, "Introduction to LangGraph", "29XE10U6ooc", "sP4CNT3pDsM"],
  [/\breact\b/i, "React hooks", "TNhaISOUy6Q"],
  [/\bpython\b/i, "Python in 100 seconds", "x7X9w_GIm1s"],
  [/system design/i, "System design interviews", "i7twT3x5yv8"],
  [
    /\b(dsa|coding interview)\b/i,
    "Coding interview preparation",
    "6ZZX9iIgFoo",
  ],
];

function Resources({ topic, reels }: { topic: string; reels: Notes["reels"] }) {
  const match = videos.find(([pattern]) => pattern.test(topic));
  const items = [
    {
      icon: CirclePlay,
      title: match?.[1] ?? "Find " + topic + " videos",
      href: match
        ? "https://www.youtube.com/watch?v=" + match[2]
        : "https://www.youtube.com/results?search_query=" +
          encodeURIComponent(topic + " interview explained"),
    },
    ...(match?.[3]
      ? [
          {
            icon: Film,
            title: "Watch a short recap",
            href: "https://www.youtube.com/shorts/" + match[3],
          },
        ]
      : []),
    ...reels.map((reel) => ({
      icon: Film,
      title: "Reel · " + reel.title,
      href: reel.url,
    })),
    {
      icon: Film,
      title: "Search Instagram Reels",
      href:
        "https://www.google.com/search?q=" +
        encodeURIComponent(
          "site:instagram.com/reel/ " + topic + " explained programming",
        ),
    },
  ];
  return (
    <div className="mt-5 border-t pt-4">
      <h3 className="mb-2 font-semibold">Resources for {topic}</h3>
      {items.map(({ icon: Icon, title, href }) => (
        <a
          key={href}
          className={link + " flex items-center gap-2 py-2"}
          href={href}
          target="_blank"
          rel="noreferrer"
        >
          <Icon size={17} className="shrink-0" />
          {title}
          <ArrowUpRight size={15} className="ml-auto shrink-0" />
        </a>
      ))}
    </div>
  );
}

function Revision({ skill }: { skill: Skill }) {
  const [notes, setNotes] = useState<Notes | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function generate() {
    setLoading(true);
    setError("");
    try {
      setNotes(
        await request<Notes>("/progress/revision", "POST", {
          topic: skill.topic,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="break-words text-sm leading-6">
      <p className={sub + " my-3"}>
        Latest score {skill.current}% · <Change skill={skill} />
      </p>
      {notes && (
        <div className="mb-4 space-y-3" aria-live="polite">
          {!notes.generated && (
            <p className={sub}>
              AI notes unavailable. Here’s a review from your saved results.
            </p>
          )}
          <p>{notes.takeaway}</p>
          <ul className="list-disc space-y-1 pl-5">
            {notes.review.map((point, i) => (
              <li key={i}>{point}</li>
            ))}
          </ul>
          <div className="rounded-xl bg-blue-50 p-4">
            <strong className="block text-blue-900">Try from memory</strong>
            {notes.exercise}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      )}
      <Button onClick={generate} disabled={loading} size="lg">
        <Sparkles />
        {loading
          ? "Preparing notes…"
          : notes
            ? "Refresh notes"
            : "Generate revision notes"}
      </Button>
      <Resources topic={skill.topic} reels={notes?.reels ?? []} />
    </div>
  );
}

function Analysis({ skills }: { skills: Skill[] }) {
  const [topic, setTopic] = useState(skills[0].topic);
  const selected = skills.find((s) => s.topic === topic)!;
  const weak = skills.filter((s) => s.weak);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-5">
      <section className={panel + " lg:col-span-3"}>
        <h2 className={heading}>Skill analysis</h2>
        <p className={sub}>
          Compare your last two scores in percentage points (pp).
        </p>
        <div className="mt-4 max-h-96 overflow-auto">
          <table className="w-full text-right text-sm tabular-nums">
            <thead className="sticky top-0 bg-white text-xs text-muted-foreground">
              <tr>
                <th className="py-3 text-left">Topic</th>
                <th>Previous</th>
                <th>Current</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {skills.map((s) => (
                <tr key={s.topic}>
                  <th
                    scope="row"
                    className="max-w-40 py-3 pr-3 text-left font-medium wrap-anywhere"
                  >
                    <a
                      href="#revision"
                      onClick={() => setTopic(s.topic)}
                      className="hover:text-primary hover:underline"
                    >
                      {s.topic}
                    </a>
                  </th>
                  <td>{s.previous === null ? "—" : s.previous + "%"}</td>
                  <td className="px-2 font-semibold">{s.current}%</td>
                  <td className="whitespace-nowrap">
                    <Change skill={s} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 border-t pt-4">
          <h3 className="font-semibold">
            Weak areas{" "}
            <span className="text-sm font-normal text-muted-foreground">
              · Below 60%
            </span>
          </h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {weak.length ? (
              weak.map((s) => (
                <a
                  key={s.topic}
                  href="#revision"
                  onClick={() => setTopic(s.topic)}
                  className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100"
                >
                  {s.topic} · {s.current}% →
                </a>
              ))
            ) : (
              <p className={sub}>All measured topics are at or above 60%.</p>
            )}
          </div>
        </div>
      </section>
      <section id="revision" className={panel + " scroll-mt-5 lg:col-span-2"}>
        <h2 className={heading + " flex items-center gap-2"}>
          <BookOpenCheck size={19} className="text-primary" />
          Revision assistant
        </h2>
        <select
          aria-label="Revision topic"
          className={picker + " mt-4 w-full"}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        >
          {skills.map((s) => (
            <option key={s.topic}>{s.topic}</option>
          ))}
        </select>
        <Revision key={topic} skill={selected} />
      </section>
    </div>
  );
}

export function ProgressDashboard() {
  const [data, setData] = useState<Progress | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    request<Progress>("/progress?timezone=" + encodeURIComponent(zone))
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [retry]);
  if (error)
    return (
      <div className={panel} role="alert">
        {error}{" "}
        <Button
          variant="outline"
          onClick={() => {
            setError("");
            setRetry(retry + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (!data)
    return (
      <p role="status" className={panel}>
        Loading progress…
      </p>
    );
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-3">
        <Performance data={data} />
        <Today plan={data.today} />
      </div>
      {!!data.skills.length && <Analysis skills={data.skills} />}
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={heading}>Interview history</h2>
          <Link className={link} href="/interview">
            Mock interviews →
          </Link>
        </div>
        {!data.history.length && (
          <p className={sub + " mt-2"}>
            Your paused interviews and completed reports will appear here.
          </p>
        )}
        <div className="mt-2 max-h-72 divide-y overflow-auto">
          {data.history.map((item) => (
            <Link
              key={item.id}
              href={"/interview?id=" + item.id}
              className="flex items-center gap-3 py-3 text-sm hover:text-primary"
            >
              <span className="shrink-0 text-muted-foreground">
                {date(item.at)}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {item.title}
              </span>
              <strong>
                {item.score === null ? "Resume" : item.score + "%"}
              </strong>
              <ArrowUpRight size={16} />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
