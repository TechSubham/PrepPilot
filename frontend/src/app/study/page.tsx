"use client";
import { More, Skeleton, useDebouncedSearch } from "@/components/feed";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  BookOpenText,
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  Layers,
  MessageSquare,
  Upload,
} from "lucide-react";
import { Workspace, Loading } from "@/components/workspace-header";
import { ChatLayout, ChatSearch, Composer } from "@/components/chat";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, request, page, mergeRows } from "@/lib/account";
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
const selected = "bg-blush text-copper hover:bg-blush";

type Job = {
  status: "queued" | "indexing" | "ready" | "failed";
  job_id?: string;
  detail?: string;
  document?: Material;
};

async function readAnswer(
  body: object,
  update: (claims: Claim[]) => void,
  key = crypto.randomUUID(),
): Promise<Reply> {
  const response = await fetch("/api/study/ask/stream", {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(240000),
    headers: {
      "X-PrepPilot": "1",
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "Idempotency-Key": key,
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
    <article className="enter space-y-5">
      <p className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-3 text-white [overflow-wrap:anywhere]">
        {turn.question}
      </p>
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blush text-primary">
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
                <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-1.5 rounded-lg border bg-muted px-2.5 py-1.5 text-xs font-medium text-accent-foreground hover:border-primary">
                  <FileText className="size-3.5 shrink-0 text-primary" />
                  <span className="truncate" title={claim.file_name}>
                    {claim.file_name}
                  </span>
                  <span className="shrink-0">· p. {claim.page}</span>
                  <ChevronDown className="size-3.5 shrink-0 group-open:rotate-180" />
                </summary>
                <blockquote className="mt-2 border-l-2 border-copper bg-blush/60 p-3 leading-6 text-accent-foreground">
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
  const [offset, setOffset] = useState(0);
  const [earlier, setEarlier] = useState(false);
  const replay = useRef<{ body: string; key: string } | null>(null);
  const prepended = useRef(false);
  const [library, setLibrary] = useState<Library>({ documents: [], chats: [] });
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [partial, setPartial] = useState<Turn | null>(null);
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState(false);
  const query = useDebouncedSearch(search);
  const docs = useMemo(
    () => library.documents.filter((d) => d.name.toLowerCase().includes(query)),
    [library.documents, query],
  );
  const chats = useMemo(
    () => library.chats.filter((c) => c.title.toLowerCase().includes(query)),
    [library.chats, query],
  );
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
    library.documents.find((d) => d.id === documentId)?.name ??
    (documentId ? "Selected document" : "All materials");

  function fail(err: unknown) {
    if (err instanceof ApiError && err.status === 401)
      window.location.replace("/");
    else setError(errorMessage(err));
  }

  useEffect(() => {
    mounted.current = true;
    let active = true;
    page<Library>("/study")
      .then((data) => {
        if (active) {
          setLibrary(data.data);
          setOffset(data.next);
        }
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
    if (prepended.current) {
      prepended.current = false;
      return;
    }
    if (turns.length || partial)
      end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, partial]);

  function start(id: string | null) {
    setDocumentId(id);
    setChatId(null);
    setTurns([]);
    setEarlier(false);
    replay.current = null;
    setError("");
    setDraft("");
  }
  async function open(chat: Chat) {
    setPending("Loading conversation…");
    setError("");
    try {
      const messages = await page<Turn[]>("/study/chats/" + chat.id);
      setDocumentId(chat.document_id);
      setChatId(chat.id);
      setTurns(messages.data);
      setEarlier(!!messages.next);
      replay.current = null;
      setDraft("");
    } catch (err) {
      fail(err);
    } finally {
      setPending("");
    }
  }
  async function upload(pdf: File) {
    if (!pdf.name.toLowerCase().endsWith(".pdf")) {
      setError("Choose a PDF file.");
      return;
    }
    setSearch("");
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
      const payload = {
        question: draft.trim(),
        chat_id: chatId,
        document_id: documentId,
        previous_turn_id: turns.at(-1)?.id,
      };
      const body = JSON.stringify(payload);
      if (replay.current?.body !== body)
        replay.current = { body, key: crypto.randomUUID() };
      const reply = await readAnswer(
        payload,
        (claims) => {
          setPending("Receiving verified answer…");
          setPartial({ id: "partial", question: draft.trim(), claims });
        },
        replay.current.key,
      );
      replay.current = null;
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
    <Workspace current="/study" title="Study library">
      <ChatLayout
        title={scope}
        label="Materials"
        onNew={() => start(documentId)}
        disabled={busy || !ready}
        aside={
          <>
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
            <button
              type="button"
              disabled={busy}
              className="upload-zone"
              data-dragging={dragging}
              onClick={() => file.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                const pdf = event.dataTransfer.files[0];
                if (pdf && !busy) upload(pdf);
              }}
            >
              <Upload size={20} />
              <strong>Add a PDF</strong>
              <span className="text-xs">Drop here or browse files</span>
            </button>
            <p className="my-3 text-xs leading-5 text-muted-foreground">
              Text PDFs up to 15 MiB and 200 pages. Gemini creates embeddings.
              Groq answers from retrieved passages.
            </p>
            {ready && (
              <ChatSearch
                value={search}
                onChange={setSearch}
                placeholder="Find a PDF or chat"
              />
            )}
            {query && !docs.length && !chats.length && (
              <p className="panel-copy">
                {offset ? "No matches in loaded items." : "No matches found."}
              </p>
            )}
            <button
              disabled={busy || !ready}
              onClick={() => start(null)}
              data-chat-row
              className={cn(row, !documentId && selected)}
            >
              <Layers size={17} />
              All materials
              {!offset && (
                <span className="ml-auto text-xs">{library.documents.length}</span>
              )}
            </button>
            {docs.map((doc) => (
              <button
                key={doc.id}
                title={doc.name}
                disabled={busy}
                onClick={() => start(doc.id)}
                data-chat-row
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
            {chats.length > 0 && (
              <>
                <h2 className="mt-4 mb-2 border-t pt-5 font-semibold">
                  Conversations
                </h2>
                {chats.map((chat) => (
                  <button
                    key={chat.id}
                    title={chat.title}
                    disabled={busy}
                    data-chat-row
                    className={cn(row, chatId === chat.id && selected)}
                    onClick={() => open(chat)}
                  >
                    <MessageSquare className="size-4 shrink-0" />
                    <span className="truncate">{chat.title}</span>
                  </button>
                ))}
              </>
            )}
            {!!offset && (
              <More
                disabled={busy}
                label="Load more materials and chats"
                load={async () => {
                  const result = await page<Library>("/study", offset);
                  setLibrary((prev) => ({
                    documents: mergeRows(prev.documents, result.data.documents),
                    chats: mergeRows(prev.chats, result.data.chats),
                  }));
                  setOffset(result.next);
                }}
              />
            )}
          </>
        }
      >
        <div className="chat-log" role="log" aria-label="Conversation">
          {earlier && chatId && (
            <More
              key={chatId}
              disabled={busy}
              label="Show earlier messages"
              load={async () => {
                setPending("Loading earlier messages…");
                try {
                  const result = await page<Turn[]>(
                    "/study/chats/" + chatId,
                    turns.length,
                  );
                  prepended.current = true;
                  setTurns((prev) => mergeRows(result.data, prev));
                  setEarlier(!!result.next);
                } finally {
                  setPending("");
                }
              }}
            />
          )}
          {pending === "Loading library…" ? (
            <Skeleton label={pending} />
          ) : turns.length || partial ? (
            turns.map((t) => <Exchange key={t.id} turn={t} />)
          ) : (
            <div className="flex min-h-full flex-col items-center justify-center text-center">
              <span className="study-art float">
                <BookOpenText size={35} strokeWidth={1.5} />
              </span>
              <h3 className="font-heading text-4xl font-bold leading-tight tracking-tight">
                {ready
                  ? "What would you like to understand?"
                  : "Study from your own notes"}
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
        <div className="chat-bottom">
          {pending && <Loading>{pending}</Loading>}
          {error && (
            <p role="alert" className="mb-3 text-sm text-rose-700">
              {error}
            </p>
          )}
          <Composer
            label="Question"
            text={draft}
            setText={setDraft}
            input={input}
            onSubmit={ask}
            disabled={!ready || busy}
            placeholder={
              ready
                ? "Ask about your materials…"
                : "Add a PDF to start chatting"
            }
            limit={1200}
          />
        </div>
      </ChatLayout>
    </Workspace>
  );
}
