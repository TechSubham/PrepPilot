"use client";

import {
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowUp, ChevronDown, Plus, Search } from "lucide-react";
import { Button } from "./ui/button";

export function ChatLayout({
  title,
  label,
  aside,
  children,
  onNew,
  disabled,
}: {
  title: string;
  label: string;
  aside: ReactNode;
  children: ReactNode;
  onNew: () => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  return (
    <div className="chat-layout stagger">
      <aside className="chat-side" data-open={open}>
        <button
          type="button"
          className="chat-picker"
          ref={picker}
          aria-expanded={open}
          aria-controls="chat-sources"
          onClick={() => setOpen(!open)}
        >
          {label}
          <ChevronDown size={17} />
        </button>
        <div
          id="chat-sources"
          onClick={(e) => {
            if (
              open &&
              e.target instanceof Element &&
              e.target.closest("[data-chat-row]")
            ) {
              setOpen(false);
              picker.current?.focus();
            }
          }}
        >
          <h2 className="panel-title mb-4 hidden md:block">{label}</h2>
          {aside}
        </div>
      </aside>
      <section className="chat-window">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
          <h2 className="truncate font-semibold" title={title}>
            {title}
          </h2>
          <Button variant="outline" disabled={disabled} onClick={onNew}>
            <Plus />
            New chat
          </Button>
        </div>
        {children}
      </section>
    </div>
  );
}

export function ChatSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="mb-4 flex items-center gap-2 rounded-xl border bg-white px-3 py-2 focus-within:border-copper">
      <Search size={16} className="shrink-0 text-muted-foreground" />
      <input
        type="search"
        className="w-full min-w-0 text-sm outline-none"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function Composer({
  onSubmit,
  label,
  input,
  text,
  setText,
  disabled,
  placeholder,
  limit,
}: {
  onSubmit: (event: FormEvent) => void;
  label: string;
  input: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  disabled: boolean;
  placeholder: string;
  limit: number;
}) {
  return (
    <form onSubmit={onSubmit} className="composer">
      <textarea
        aria-label={label}
        ref={input}
        rows={2}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        maxLength={limit}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (text.trim()) e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <Button
        type="submit"
        className="size-11"
        size="icon-lg"
        aria-label={"Send " + label.toLowerCase()}
        disabled={disabled || !text.trim()}
      >
        <ArrowUp />
      </Button>
    </form>
  );
}
