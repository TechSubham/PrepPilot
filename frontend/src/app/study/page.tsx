"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  Layers,
  LoaderCircle,
  MessageSquare,
  Plus,
  Upload,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, request } from "@/lib/account";
import { cn } from "@/lib/utils";

type Material = { id: string; name: string; pages: number };
type Chat = { id: string; title: string; document_id: string | null };
type Claim = {
  answer: string;
  file_name: string;
  page: number;
  quote: string;
  chunk_id: string;
};
type Turn = { id: string; question: string; claims: Claim[] };
type Library = { documents: Material[]; chats: Chat[] };
type Reply = { turn: Turn; chat: Chat };
const row =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-muted";
const selected = "bg-blue-50 text-blue-800 hover:bg-blue-50";

type Job = {
  status: "queued" | "indexing" | "ready" | "failed";
  job_id?: string;
  detail?: string;
  document?: Material;
};

async function readAnswer(
  body: object,
  update: (claims: Claim[]) => void,
): Promise<Reply> {
  const response = await fetch("/api/study/ask/stream", {
    method: "POST",
    cache: "no-store",
    headers: {
      "X-PrepPilot": "1",
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      data?.detail ?? "Could not load an answer.",
    );
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const claims: Claim[] = [];
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const lines = event.split(/\r?\n/);
        const type = lines
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim();
        const data = lines.find((line) => line.startsWith("data:"))?.slice(5);
        if (!data) continue;
        if (type === "done") return JSON.parse(data) as Reply;
        if (type === "delta") {
          const { index, claim }: { index: number; claim: Claim } =
            JSON.parse(data);
          claims[index] = {
            ...claim,
            answer: (claims[index]?.answer ?? "") + claim.answer,
          };
          update([...claims]);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new ApiError(
    502,
    "The stream ended early. Reload your library to reopen the saved conversation.",
  );
}

function Exchange({ turn }: { turn: Turn }) {
  return (
    <article className="space-y-5">
      <p className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-3 text-white [overflow-wrap:anywhere]">
        {turn.question}
      </p>
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-primary">
          <BookOpen size={17} />
        </span>
        <div className="min-w-0 space-y-4 pt-1 [overflow-wrap:anywhere]">
          {turn.claims.length === 0 && (
            <p>
              I couldn’t find enough evidence in the selected material. Try a
              more specific question or choose another PDF.
            </p>
          )}
          {turn.claims.map((claim, i) => (
            <div key={i}>
              <p className="whitespace-pre-wrap leading-6">{claim.answer}</p>
              <details className="group mt-2">
                <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-1.5 rounded-lg border bg-muted px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-primary">
                  <FileText className="size-3.5 shrink-0 text-primary" />
                  <span className="truncate" title={claim.file_name}>
                    {claim.file_name}
                  </span>
                  <span className="shrink-0">· p. {claim.page}</span>
                  <ChevronDown className="size-3.5 shrink-0 group-open:rotate-180" />
                </summary>
                <blockquote className="mt-2 border-l-2 border-blue-300 bg-blue-50/60 p-3 leading-6 text-slate-700">
                  {claim.quote}
                </blockquote>
              </details>
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}

export default function Study() {
  const [library, setLibrary] = useState<Library>({ documents: [], chats: [] });
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [partial, setPartial] = useState<Turn | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("Loading library…");
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = !!pending;
  const ready = library.documents.length > 0;
  const scope =
    library.documents.find((d) => d.id === documentId)?.name ?? "All materials";

  function fail(err: unknown) {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }

  useEffect(() => {
    mounted.current = true;
    let active = true;
    request<Library>("/study")
      .then((data) => {
        if (active) setLibrary(data);
      })
      .catch((err) => {
        if (active) fail(err);
      })
      .finally(() => {
        if (active) setPending("");
      });
    return () => {
      mounted.current = false;
      active = false;
    };
  }, []);
  useEffect(() => {
    if (turns.length || partial)
      end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, partial]);

  function start(id: string | null) {
    setDocumentId(id);
    setChatId(null);
    setTurns([]);
    setError("");
    setDraft("");
  }
  async function open(chat: Chat) {
    setPending("Loading conversation…");
    setError("");
    try {
      const messages = await request<Turn[]>("/study/chats/" + chat.id);
      setDocumentId(chat.document_id);
      setChatId(chat.id);
      setTurns(messages);
      setDraft("");
    } catch (err) {
      fail(err);
    } finally {
      setPending("");
    }
  }
  async function upload(pdf: File) {
    if (pdf.size > 15 * 1024 * 1024) {
      setError("Choose a PDF up to 15 MiB.");
      return;
    }
    setPending("Reading and indexing your PDF…");
    setError("");
    try {
      const form = new FormData();
      form.set("file", pdf);
      const result = await request<Material | Job>(
        "/study/documents",
        "POST",
        form,
      );
      let doc: Material;
      if ("status" in result) {
        setPending(
          "PDF queued for indexing. You can leave and return to your library.",
        );
        const deadline = Date.now() + 15 * 60 * 1000;
        while (true) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (!mounted.current) return;
          const job = await request<Job>("/study/jobs/" + result.job_id);
          if (job.status === "ready" && job.document) {
            doc = job.document;
            break;
          }
          if (job.status === "failed")
            throw new ApiError(422, job.detail ?? "Indexing failed.");
          if (Date.now() > deadline)
            throw new ApiError(
              504,
              "Indexing is taking longer than expected. Check your library later.",
            );
          if (job.status === "indexing")
            setPending("Indexing your PDF in the background…");
        }
      } else doc = result;
      setLibrary((prev) => ({
        ...prev,
        documents: [doc, ...prev.documents.filter((d) => d.id !== doc.id)],
      }));
      start(doc.id);
    } catch (err) {
      fail(err);
    } finally {
      setPending("");
    }
  }
  async function ask(e: FormEvent) {
    e.preventDefault();
    if (busy || !draft.trim() || !ready) return;
    setPending("Checking your sources…");
    setError("");
    try {
      const reply = await readAnswer(
        {
          question: draft.trim(),
          chat_id: chatId,
          document_id: documentId,
          previous_turn_id: turns.at(-1)?.id,
        },
        (claims) => {
          setPending("Receiving verified answer…");
          setPartial({ id: "partial", question: draft.trim(), claims });
        },
      );
      setChatId(reply.chat.id);
      setTurns((prev) => [...prev, reply.turn]);
      setDraft("");
      setLibrary((prev) => ({
        ...prev,
        chats: [
          reply.chat,
          ...prev.chats.filter((c) => c.id !== reply.chat.id),
        ],
      }));
    } catch (err) {
      fail(err);
    } finally {
      setPartial(null);
      setPending("");
    }
  }
  return (
    <>
      <header className="border-b bg-white">
        <div className="mx-auto flex h-18 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Brand />
          <Link
            href="/dashboard"
            className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-primary"
          >
            <ArrowLeft size={16} />
            Dashboard
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
        <h1 className="mb-5 text-3xl font-semibold tracking-tight">
          Study assistant
        </h1>
        <div className="grid gap-5 md:grid-cols-[17rem_minmax(0,1fr)]">
          <aside className="max-h-[45dvh] overflow-auto rounded-2xl border bg-white p-4 shadow-xs md:max-h-[max(560px,calc(100dvh-200px))]">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">Library</h2>
              <input
                ref={file}
                hidden
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  const pdf = e.target.files?.[0];
                  e.target.value = "";
                  if (pdf) upload(pdf);
                }}
              />
              <Button disabled={busy} onClick={() => file.current?.click()}>
                <Upload />
                Add PDF
              </Button>
            </div>
            <p className="mb-3 px-1 text-xs leading-5 text-muted-foreground">
              Text PDFs up to 15 MiB and 200 pages. Gemini creates embeddings.
              Groq answers questions using retrieved passages.
            </p>
            <button
              disabled={busy || !ready}
              onClick={() => start(null)}
              className={cn(row, !documentId && selected)}
            >
              <Layers size={17} />
              All materials
              <span className="ml-auto text-xs">
                {library.documents.length}
              </span>
            </button>
            {library.documents.map((doc) => (
              <button
                key={doc.id}
                title={doc.name}
                disabled={busy}
                onClick={() => start(doc.id)}
                className={cn(row, documentId === doc.id && selected)}
              >
                <FileText className="size-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate">{doc.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {doc.pages} {doc.pages === 1 ? "page" : "pages"}
                  </span>
                </span>
                {doc.id === documentId && (
                  <Check className="ml-auto size-4 shrink-0" />
                )}
              </button>
            ))}
            {library.chats.length > 0 && (
              <>
                <h2 className="mt-4 mb-2 border-t pt-5 font-semibold">
                  Conversations
                </h2>
                {library.chats.map((chat) => (
                  <button
                    key={chat.id}
                    title={chat.title}
                    disabled={busy}
                    className={cn(row, chatId === chat.id && selected)}
                    onClick={() => open(chat)}
                  >
                    <MessageSquare className="size-4 shrink-0" />
                    <span className="truncate">{chat.title}</span>
                  </button>
                ))}
              </>
            )}
          </aside>
          <section className="flex h-[max(540px,calc(100dvh-200px))] min-w-0 flex-col rounded-2xl border bg-white shadow-xs">
            <div className="flex items-center justify-between gap-3 border-b p-4 sm:px-6">
              <h2 className="truncate font-semibold" title={scope}>
                {scope}
              </h2>
              <Button
                variant="outline"
                disabled={busy || !ready}
                onClick={() => start(documentId)}
              >
                <Plus />
                New chat
              </Button>
            </div>
            <div
              className="flex-1 space-y-6 overflow-auto p-5 text-sm sm:p-7"
              role="log"
              aria-label="Conversation"
            >
              {turns.length || partial ? (
                turns.map((t) => <Exchange key={t.id} turn={t} />)
              ) : (
                <div className="flex min-h-full flex-col items-center justify-center text-center">
                  <span className="mb-5 grid size-14 place-items-center rounded-2xl bg-blue-50 text-primary">
                    <BookOpen size={28} />
                  </span>
                  <h3 className="text-2xl font-semibold tracking-tight">
                    {ready
                      ? "What would you like to understand?"
                      : "Add your first study material"}
                  </h3>
                  <p className="mt-2 max-w-sm leading-6 text-muted-foreground">
                    {ready
                      ? "Expand a citation to read the exact passage behind an answer."
                      : "Upload notes or a paper to ask questions and see the page behind each answer."}
                  </p>
                  {ready ? (
                    <div className="mt-5 flex flex-wrap justify-center gap-2">
                      {[
                        "Summarize the main ideas",
                        "Which key terms should I review?",
                      ].map((s) => (
                        <Button
                          key={s}
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setDraft(s);
                            input.current?.focus();
                          }}
                        >
                          {s}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <Button
                      className="mt-5 h-10 px-4"
                      disabled={busy}
                      onClick={() => file.current?.click()}
                    >
                      <Upload />
                      Choose a PDF
                    </Button>
                  )}
                </div>
              )}
              {partial && <Exchange turn={partial} />}
              <div ref={end} />
            </div>
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              {pending && (
                <p
                  role="status"
                  className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"
                >
                  <LoaderCircle className="size-4 animate-spin" />
                  {pending}
                </p>
              )}
              {error && (
                <p role="alert" className="mb-3 text-sm text-rose-700">
                  {error}
                </p>
              )}
              <form
                onSubmit={ask}
                className="flex items-end gap-2 rounded-xl border p-2 shadow-xs focus-within:border-primary"
              >
                <textarea
                  aria-label="Question"
                  ref={input}
                  className="min-w-0 flex-1 resize-none p-2 text-sm outline-none"
                  rows={2}
                  value={draft}
                  disabled={!ready || busy}
                  placeholder={
                    ready
                      ? "Ask about your materials…"
                      : "Add a PDF to start chatting"
                  }
                  maxLength={1200}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                <Button
                  size="icon-lg"
                  type="submit"
                  aria-label="Send question"
                  disabled={busy || !draft.trim() || !ready}
                >
                  <ArrowUp />
                </Button>
              </form>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
