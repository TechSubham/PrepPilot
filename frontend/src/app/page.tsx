"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, request } from "@/lib/account";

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

  return (
    <main className="grid min-h-dvh place-items-center px-5 py-10">
      <div className="w-full max-w-[960px]">
        <div className="grid overflow-hidden rounded-3xl border bg-white shadow-xl shadow-blue-950/5 md:grid-cols-2">
          <section className="flex flex-col items-start bg-[#edf5ff] px-7 py-6 md:p-11 md:pb-0">
            <Brand />
            <div className="my-auto hidden pt-14 md:block">
              <h1 className="text-[42px] leading-[1.12] font-semibold tracking-[-.045em]">
                Your study plan,
                <br />
                <span className="text-primary">one task at a time.</span>
              </h1>
              <p className="mt-5 max-w-xs text-[16px] leading-7 text-slate-600">
                Keep track of what to practice next and see how far you’ve come.
              </p>
            </div>
            <div
              aria-hidden
              className="hidden h-56 w-[calc(100%+5.5rem)] -mx-11 bg-[url('/flight.svg')] bg-cover bg-right-bottom mask-t-from-70% md:block"
            />
          </section>
          <section className="px-7 py-10 sm:p-12 md:py-16">
            <h2 className="text-[32px] font-semibold tracking-tight">
              {signup ? "Create account" : "Welcome back"}
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              {signup
                ? "Start your personal study plan."
                : "Sign in to your PrepPilot account."}
            </p>
            <form
              key={String(signup)}
              onSubmit={submit}
              className="mt-8 space-y-5 text-sm font-medium"
            >
              <label className="block">
                Email address
                <span className="mt-2 flex items-center gap-3 rounded-xl border px-3.5 focus-within:border-primary">
                  <Mail size={18} className="text-muted-foreground" />
                  <input
                    className="h-12 w-full outline-none"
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
                <span className="mt-2 flex items-center gap-3 rounded-xl border px-3.5 focus-within:border-primary">
                  <LockKeyhole size={18} className="text-muted-foreground" />
                  <input
                    className="h-12 min-w-0 flex-1 outline-none"
                    required
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete={signup ? "new-password" : "current-password"}
                    minLength={12}
                    maxLength={128}
                    placeholder={
                      signup ? "At least 12 characters" : "Enter your password"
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
                className="mt-2 h-12 w-full gap-2 rounded-xl text-base"
                disabled={busy}
              >
                {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}{" "}
                <ArrowRight />
              </Button>
            </form>
            <p className="mt-7 text-center text-sm text-muted-foreground">
              {signup ? "Already have an account?" : "New to PrepPilot?"}{" "}
              <button
                className="font-semibold text-primary hover:underline"
                disabled={busy}
                onClick={() => {
                  setSignup(!signup);
                  setError("");
                  setVisible(false);
                }}
              >
                {signup ? "Sign in" : "Create account"}
              </button>
            </p>
          </section>
        </div>
        <div className="mt-6 text-center text-sm text-muted-foreground">
          <Link href="/status" className="hover:underline">
            System status
          </Link>
        </div>
      </div>
    </main>
  );
}
