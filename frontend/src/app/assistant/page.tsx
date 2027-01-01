"use client";
import { More, Skeleton, useDebouncedSearch } from "@/components/feed";

import Image from "next/image";
import Link from "next/link";
import logo from "@/components/brand-mark.svg";
import {
  useCallback,
  useMemo,
  useEffect,
  useState,
  useRef,
  type FormEvent,
} from "react";
import {
  ArrowUpRight,
  BookOpen,
  CodeXml,
  MessageCircle,
  Sparkles,
  Target,
} from "lucide-react";
import { Workspace, Loading } from "@/components/workspace-header";
import { ChatLayout, ChatSearch, Composer } from "@/components/chat";
import { Button } from "@/components/ui/button";
import { request, ApiError, errorMessage, page, mergeRows } from "@/lib/account";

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

const suggestions = [
  [Target, "Skill gaps", "Which skills should I work on next?", "green"],
  [CodeXml, "Project prep", "Help me prepare for a project interview.", "clay"],
  [BookOpen, "Revision", "Summarize the main ideas in my notes.", "honey"],
] as const;

export default function AssistantPage() {
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [chat, setChat] = useState<Chat | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [sending, setSending] = useState(false);
  const query = useDebouncedSearch(search);
  const matches = useMemo(
    () => threads.filter((t) => t.title.toLowerCase().includes(query)),
    [threads, query],
  );
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat, sending]);

  const failed = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }, []);

  useEffect(() => {
    let active = true;
    page<Thread[]>("/assistant")
      .then((data) => {
        if (active) {
          setThreads((prev) => mergeRows(prev, data.data));
          setOffset(data.next);
        }
      })
      .catch((err) => {
        if (active) failed(err);
      })
      .finally(() => {
        if (active) setLoading(false);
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
      setThreads((list) => [
        { id: data.id, title: data.title },
        ...list.filter((t) => t.id !== data.id),
      ]);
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
    if (!text.trim() || busy) return;
    setSending(true);
    const sent = await run(() =>
      request<Chat>("/assistant", "POST", {
        message: text,
        thread_id: chat?.id,
      }),
    );
    setSending(false);
    if (sent) setText("");
  }

  return (
    <Workspace current="/assistant" title="Assistant">
      <ChatLayout
        title={chat?.title || "PrepPilot"}
        label="Conversations"
        disabled={busy}
        onNew={() => {
          setChat(null);
          setText("");
          setError("");
          input.current?.focus();
        }}
        aside={
          <>
            {threads.length > 0 && (
              <ChatSearch
                value={search}
                onChange={setSearch}
                placeholder="Search chats"
              />
            )}
            {loading && <Skeleton compact label="Loading conversations…" />}
            {!loading && !matches.length && (
              <p className="panel-copy">
                {threads.length
                  ? offset
                    ? "No matches in loaded chats."
                    : "No matching chats."
                  : "Your conversations will appear here."}
              </p>
            )}
            {matches.map((t) => (
              <button
                key={t.id}
                className="chat-row"
                data-chat-row
                aria-current={chat?.id === t.id}
                title={t.title}
                disabled={busy}
                onClick={async () => {
                  if (await run(() => request<Chat>("/assistant/" + t.id)))
                    setText("");
                }}
              >
                <MessageCircle size={16} className="shrink-0" />
                <span className="truncate">{t.title}</span>
              </button>
            ))}
            {!!offset && (
              <More
                disabled={busy}
                label="Load older chats"
                load={async () => {
                  const result = await page<Thread[]>("/assistant", offset);
                  setThreads((prev) => mergeRows(prev, result.data));
                  setOffset(result.next);
                }}
              />
            )}
          </>
        }
      >
        <div
          role="log"
          aria-label="Conversation"
          ref={log}
          className="chat-log"
        >
          {!chat && !sending && (
            <div className="flex min-h-full flex-col items-center justify-center text-center">
              <div className="orbit">
                <Image
                  src={logo}
                  alt=""
                  width={68}
                  height={44}
                  className="h-auto w-[94%]"
                />
              </div>
              <h2 className="display-text">
                What shall we <em className="text-copper">practice?</em>
              </h2>
              <p className="panel-copy mt-2">
                Pick a starting point or ask your own question.
              </p>
              <div className="suggestions stagger">
                {suggestions.map(([Icon, title, prompt, tone]) => (
                  <button
                    key={title}
                    type="button"
                    className="lift"
                    disabled={busy}
                    onClick={() => {
                      setText(prompt);
                      input.current?.focus();
                    }}
                  >
                    <span className="icon-box" data-tone={tone}>
                      <Icon />
                    </span>
                    <strong>{title}</strong>
                    <span className="text-muted-foreground">{prompt}</span>
                    <ArrowUpRight size={15} />
                  </button>
                ))}
              </div>
            </div>
          )}
          {chat?.messages.map((m, i) => (
            <article
              key={chat.id + i}
              className="message enter"
              data-user={m.role === "user"}
            >
              {m.role !== "user" && (
                <h3 className="mb-2 flex items-center gap-2 font-semibold text-copper capitalize">
                  <Sparkles size={16} />
                  {m.agent ? m.agent + " agent" : "PrepPilot"}
                </h3>
              )}
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.links?.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="mt-3 mr-2 inline-flex items-center gap-2 rounded-xl border bg-background px-3 py-2 font-semibold text-copper hover:bg-blush"
                >
                  {link.label}
                  <ArrowUpRight size={14} />
                </Link>
              ))}
            </article>
          ))}
          {sending && (
            <article
              className="message enter whitespace-pre-wrap"
              data-user="true"
            >
              {text}
            </article>
          )}
          {busy && (
            <Loading>{sending ? "Thinking…" : "Loading conversation…"}</Loading>
          )}
        </div>
        <div className="chat-bottom">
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
          <Composer
            input={input}
            onSubmit={send}
            text={sending ? "" : text}
            setText={setText}
            label="Message"
            disabled={busy}
            placeholder="Ask PrepPilot…"
            limit={2000}
          />
        </div>
      </ChatLayout>
    </Workspace>
  );
}
