"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { request, ApiError, errorMessage } from "@/lib/account";

type Chat = {
  id: string;
  title: string;
  pending: boolean;
  error: string | null;
  messages: {
    role: "user" | "assistant";
    agent?: string;
    content: string;
    links?: { label: string; href: string }[];
  }[];
};
type Thread = { id: string; title: string };

export default function AssistantPage() {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [chat, setChat] = useState<Chat | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const failed = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }, []);

  useEffect(() => {
    let active = true;
    request<Thread[]>("/assistant")
      .then((data) => {
        if (active) setThreads(data);
      })
      .catch((err) => {
        if (active) failed(err);
      });
    return () => {
      active = false;
    };
  }, [failed]);

  async function run(action: () => Promise<Chat>) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const data = await action();
      setChat(data);
      setError(data.error ?? "");
      setThreads(await request<Thread[]>("/assistant"));
      return true;
    } catch (err) {
      failed(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const sent = await run(() =>
      request<Chat>("/assistant", "POST", {
        message: text,
        thread_id: chat?.id,
      }),
    );
    if (sent) setText("");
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
      <main className="mx-auto max-w-3xl space-y-5 px-5 py-9">
        <h1 className="text-3xl font-semibold tracking-tight">Assistant</h1>
        <div className="flex gap-2">
          <select
            aria-label="Conversation"
            className="min-w-0 grow rounded-lg border bg-white p-2 text-sm"
            value={chat?.id ?? ""}
            disabled={busy}
            onChange={(e) => {
              const id = e.target.value;
              if (id) run(() => request<Chat>(`/assistant/${id}`));
              else setChat(null);
            }}
          >
            <option value="">New conversation</option>
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>

        {!chat && (
          <p className="text-sm text-muted-foreground">
            Ask about your resume, a mock interview, your study material or what
            to study next.
          </p>
        )}
        <ul className="space-y-3" aria-live="polite">
          {chat?.messages.map((m, i) => (
            <li
              key={i}
              className={`rounded-2xl border p-4 text-sm ${m.role === "user" ? "ml-8 bg-blue-50" : "mr-8 bg-white"}`}
            >
              <span className="mb-1 block text-xs font-semibold text-muted-foreground capitalize">
                {m.role === "user" ? "You" : `${m.agent} agent`}
              </span>
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.links?.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="mt-2 mr-4 inline-block font-medium text-primary"
                >
                  {link.label}
                </Link>
              ))}
            </li>
          ))}
        </ul>

        {busy && (
          <p role="status" className="flex items-center gap-2 text-sm">
            <LoaderCircle className="size-4 animate-spin" />
            Working…
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">
            {error}
          </p>
        )}
        {chat?.pending && !busy && (
          <Button
            variant="outline"
            onClick={() =>
              run(() => request<Chat>(`/assistant/${chat.id}/retry`, "POST"))
            }
          >
            Retry last message
          </Button>
        )}
        <form onSubmit={send} className="flex gap-2">
          <input
            aria-label="Message"
            className="min-w-0 grow rounded-xl border bg-white px-3 text-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            disabled={busy}
            required
          />
          <Button type="submit" className="h-11" disabled={busy || !text.trim()}>
            Send
          </Button>
        </form>
      </main>
    </>
  );
}
