"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  Plus,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, request } from "@/lib/account";

const steps = [
  [
    "Choose your focus",
    "Pick a role, share your resume or bring a public GitHub project.",
  ],
  [
    "Practice an interview",
    "Answer one question at a time. Follow-ups adapt to what you say.",
  ],
  [
    "Review your answers",
    "See what you missed and use your feedback to plan the next session.",
  ],
];

const questions = [
  [
    "Do I need a resume to get started?",
    "No. Choose a technical, HR or topic interview and enter the role you’re preparing for. You can add a resume later.",
  ],
  [
    "Can I practice with my own code?",
    "Yes. Choose GitHub repository in Mock interview and paste a public repository URL. PrepPilot reads selected source files and uses them to ask questions about your implementation. Only share code you have permission to use.",
  ],
  [
    "Can I pause an interview?",
    "Yes. Choose Pause and exit. Your interview history on the dashboard lets you resume the session or revisit a completed report.",
  ],
];

export default function Home() {
  const [signup, setSignup] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let active = true;
    request("/auth/me")
      .then(() => {
        if (active) window.location.replace("/dashboard");
      })
      .catch((err) => {
        if (!active) return;
        if (!(err instanceof ApiError && err.status === 401))
          setError(errorMessage(err));
        setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const credentials = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await request(
        signup ? "/auth/signup" : "/auth/login",
        "POST",
        credentials,
      );
      window.location.replace("/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  function switchMode() {
    setSignup(!signup);
    setError("");
    setVisible(false);
    document.getElementById("account")?.scrollIntoView({ block: "nearest" });
  }

  return (
    <>
      <header className="border-b bg-card">
        <div className="landing-width flex h-18 items-center justify-between sm:h-20">
          <Brand />
          <nav
            className="flex items-center gap-9 text-sm font-medium"
            aria-label="Main"
          >
            <a className="hidden hover:text-copper sm:block" href="#how">
              How it works
            </a>
            <a className="hidden hover:text-copper sm:block" href="#faq">
              FAQs
            </a>
            <button
              type="button"
              onClick={switchMode}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-full border border-primary px-4 py-2.5 text-xs font-semibold transition-colors hover:bg-primary hover:text-white max-[23rem]:px-3 sm:px-5 sm:text-sm"
            >
              {signup ? "Sign in" : "Create account"}
              <ArrowUpRight className="hidden size-4 sm:block" />
            </button>
          </nav>
        </div>
      </header>
      <main className="bg-card">
        <div className="welcome">
          <div className="landing-width welcome-grid">
            <section className="intro">
              <p className="eyebrow">AI interview coach</p>
              <h1>
                Interview prep,
                <br />
                <em className="text-copper">made personal.</em>
              </h1>
              <p className="intro-copy">
                Practice with questions based on your resume, your code and the
                role you want. Get feedback after every answer.
              </p>
            </section>
            <section
              className="access-card"
              id="account"
              aria-labelledby="account-title"
            >
              <h2
                id="account-title"
                className="font-heading text-[2.6rem] leading-[1.07] font-bold tracking-tight"
              >
                {signup ? "Create account" : "Welcome back"}
              </h2>
              <p className="mt-2 text-[15px] text-muted-foreground">
                {signup
                  ? "Set up your personal interview practice."
                  : "Sign in to continue your preparation."}
              </p>
              <form
                key={String(signup)}
                onSubmit={submit}
                className="mt-7 space-y-5 text-sm font-semibold"
              >
                <label className="block">
                  Email address
                  <span className="mt-2 flex items-center gap-3 rounded-xl border border-input bg-card px-3.5 font-normal transition-shadow focus-within:border-copper focus-within:ring-3 focus-within:ring-copper/10">
                    <Mail size={18} className="text-muted-foreground" />
                    <input
                      className="h-12 min-w-0 flex-1 outline-none"
                      required
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                    />
                  </span>
                </label>
                <label className="block">
                  Password
                  <span className="mt-2 flex items-center gap-3 rounded-xl border border-input bg-card px-3.5 font-normal transition-shadow focus-within:border-copper focus-within:ring-3 focus-within:ring-copper/10">
                    <LockKeyhole size={18} className="text-muted-foreground" />
                    <input
                      className="h-12 min-w-0 flex-1 outline-none"
                      required
                      name="password"
                      type={visible ? "text" : "password"}
                      autoComplete={
                        signup ? "new-password" : "current-password"
                      }
                      minLength={12}
                      maxLength={128}
                      placeholder={
                        signup
                          ? "At least 12 characters"
                          : "Enter your password"
                      }
                    />
                    <button
                      type="button"
                      aria-label={visible ? "Hide password" : "Show password"}
                      onClick={() => setVisible(!visible)}
                      className="text-muted-foreground"
                    >
                      {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </span>
                </label>
                {signup && (
                  <p className="text-xs text-muted-foreground">
                    Use 12 to 128 characters.
                  </p>
                )}
                {error && (
                  <p role="alert" className="text-rose-700">
                    {error}
                  </p>
                )}
                <Button
                  type="submit"
                  className="mt-1 h-13 w-full gap-3 rounded-full text-[15px] font-semibold"
                  disabled={busy}
                >
                  {busy
                    ? "Please wait…"
                    : signup
                      ? "Create account"
                      : "Sign in"}{" "}
                  <ArrowRight className="text-gold" />
                </Button>
              </form>
              <p className="mt-6 text-center text-sm text-muted-foreground">
                {signup ? "Already have an account?" : "New to PrepPilot?"}{" "}
                <button
                  className="font-bold text-copper underline underline-offset-4"
                  disabled={busy}
                  onClick={switchMode}
                >
                  {signup ? "Sign in" : "Create account"}
                </button>
              </p>
            </section>
          </div>
        </div>
        <section id="how" className="landing-width editorial-section">
          <div>
            <h2>
              How PrepPilot
              <br className="hidden lg:block" /> works
            </h2>
          </div>
          <ol className="grid gap-8 sm:grid-cols-3">
            {steps.map(([title, copy], index) => (
              <li className="border-t border-input pt-5" key={title}>
                <span className="mb-5 grid size-10 place-items-center rounded-full bg-primary text-sm font-semibold text-gold">
                  {index + 1}
                </span>
                <h3 className="mb-2 text-lg font-bold tracking-tight">
                  {title}
                </h3>
                <p className="text-[15px] leading-6 text-muted-foreground">
                  {copy}
                </p>
              </li>
            ))}
          </ol>
        </section>
        <section id="faq" className="bg-blush">
          <div className="landing-width editorial-section">
            <h2>
              Frequently asked
              <br className="hidden lg:block" /> questions
            </h2>
            <div className="divide-y border-y">
              {questions.map(([question, answer]) => (
                <details key={question} className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-5 py-5 font-semibold">
                    {question}
                    <Plus className="size-5 shrink-0 transition-transform group-open:rotate-45" />
                  </summary>
                  <p className="max-w-prose pb-6 leading-7 text-muted-foreground">
                    {answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <footer className="landing-width flex items-center justify-between py-7 text-sm text-muted-foreground">
        <span>PrepPilot AI</span>
        <Link href="/status" className="hover:underline">
          System status ↗
        </Link>
      </footer>
    </>
  );
}
