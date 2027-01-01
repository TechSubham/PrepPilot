"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
  type TransitionEvent,
} from "react";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardCheck,
  FileSearch,
  History,
  LayoutDashboard,
  MessagesSquare,
  NotebookPen,
  Route,
  Search,
  Sparkles,
  Target,
  X,
} from "lucide-react";

export const sections = [
  ["/dashboard", "Dashboard", LayoutDashboard],
  ["/interview", "Interview", MessagesSquare],
  ["/study", "Study", BookOpen],
  ["/roadmap", "Roadmap", Route],
  ["/assistant", "Assistant", Sparkles],
] as const;
export const shortcuts = [
  ["/dashboard#history", "Interview history", History],
  ["/dashboard#tasks", "My tasks", ClipboardCheck],
  ["/dashboard#analyzer", "Resume & job", FileSearch],
  ["/status", "System status", Activity],
] as const;
const destinations = [
  ...sections,
  ...shortcuts,
  ["/dashboard#progress", "Performance", ChartNoAxesCombined],
  ["/dashboard#skills", "Skills", Target],
  ["/dashboard#today", "Today’s plan", CalendarDays],
  ["/dashboard#revision", "Revision notes", NotebookPen],
] as const;

// Red and green encode horizontal and vertical displacement. The middle of
// each axis is almost neutral so small text stays legible once the lens settles.
const map =
  "data:image/svg+xml," +
  encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="120" height="48">
  <defs>
    <linearGradient id="x">
      <stop stop-color="#ff0000"/><stop offset=".18" stop-color="#940000"/>
      <stop offset=".5" stop-color="#800000"/><stop offset=".82" stop-color="#6c0000"/>
      <stop offset="1" stop-color="#000"/>
    </linearGradient>
    <linearGradient id="y" x2="0" y2="1">
      <stop stop-color="#00ff00"/><stop offset=".25" stop-color="#008a00"/>
      <stop offset=".75" stop-color="#007600"/><stop offset="1" stop-color="#000"/>
    </linearGradient>
  </defs>
  <path fill="url(#x)" d="M0 0h120v48H0z"/>
  <path fill="url(#y)" style="mix-blend-mode:screen" d="M0 0h120v48H0z"/>
</svg>`);

function TabStrip({
  active,
  folded,
  close,
}: {
  active: number;
  folded: boolean;
  close: () => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const selected = folded ? active : (hover ?? active);
  const filter = useId();
  const windowRef = useRef<HTMLDivElement>(null);
  // Refract only during travel. At rest, leave the selected label sharp.
  function refract(e: TransitionEvent<HTMLDivElement>) {
    if (
      e.target !== e.currentTarget ||
      e.nativeEvent.propertyName !== "transform" ||
      !windowRef.current
    )
      return;
    windowRef.current.style.filter =
      e.type === "transitionrun" ? `url(#${filter})` : "";
  }
  const Active = sections[active][2];
  return (
    <div className="tab-clip">
      <svg className="absolute size-0" aria-hidden="true">
        <defs>
          <filter
            id={filter}
            x="0"
            y="0"
            width="100%"
            height="100%"
            colorInterpolationFilters="sRGB"
          >
            <feImage
              href={map}
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              result="map"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="map"
              scale="11"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
      <nav
        aria-label="Workspace"
        className="tab-track"
        inert={folded}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
      >
        {sections.map(([href, label, Icon], i) => (
          <Link
            key={href}
            href={href}
            aria-label={label}
            aria-current={i === active ? "page" : undefined}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") setHover(i);
            }}
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) setHover(i);
            }}
            onClick={() => {
              setHover(null);
              close();
            }}
          >
            <Icon />
            <span>{label}</span>
          </Link>
        ))}
        <div
          aria-hidden="true"
          className="tab-lens glass-shine"
          onTransitionRun={refract}
          onTransitionEnd={refract}
          onTransitionCancel={refract}
          style={{ transform: `translateX(${100 * selected}%)` }}
        >
          <div className="lens-window" ref={windowRef}>
            <div
              className="lens-reflection"
              style={{ transform: `translateX(${-20 * selected}%)` }}
            >
              {sections.map(([href, label, Icon]) => (
                <span key={href}>
                  <Icon />
                  <span>{label}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </nav>
      <button
        className="folded-tab glass-shine"
        type="button"
        inert={!folded}
        aria-label={"Return to " + sections[active][1]}
        onClick={close}
      >
        <Active size={20} />
      </button>
    </div>
  );
}

export function GlassDock({
  active,
  open,
  toggle,
  trigger,
}: {
  active: number;
  open: boolean;
  toggle: (value: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) field.current?.focus({ preventScroll: true });
  }, [open]);
  const hits = destinations.filter(([href, label]) =>
    (label + " " + href).toLowerCase().includes(query.trim().toLowerCase()),
  );
  function close() {
    toggle(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div
      className="glass-dock"
      data-search={open}
      onKeyDown={(e) => {
        if (!open) return;
        const links = Array.from(results.current?.querySelectorAll("a") ?? []);
        const index = links.findIndex((a) => a === document.activeElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const next = index + (e.key === "ArrowDown" ? 1 : -1);
          (links[next] ?? field.current)?.focus();
        } else if (e.key === "Enter" && e.target === field.current) {
          e.preventDefault();
          links[0]?.click();
        }
      }}
    >
      <TabStrip
        active={active}
        folded={open}
        close={() => (open ? close() : toggle(false))}
      />
      <div className="search-capsule">
        <button
          ref={trigger}
          type="button"
          aria-label="Search workspace"
          aria-expanded={open}
          aria-controls="workspace-search"
          tabIndex={open ? -1 : 0}
          onClick={() => {
            if (open) field.current?.focus();
            else {
              setQuery("");
              toggle(true);
            }
          }}
        >
          <Search size={20} />
        </button>
        <input
          ref={field}
          type="search"
          inert={!open}
          value={query}
          aria-label="Search pages and tools"
          placeholder="Search pages and tools"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          inert={!open}
          onClick={close}
          aria-label="Close search"
        >
          <X size={17} />
        </button>
      </div>
      <div
        className="flight-popup search-results"
        ref={results}
        inert={!open}
        id="workspace-search"
        data-open={open}
        role="region"
        aria-label="Search results"
      >
        <p className="section-kicker">
          {query.trim() ? "Results" : "Pages & tools"}
        </p>
        {hits.map(([href, label, Icon]) => (
          <Link key={href} href={href} onClick={close}>
            <Icon />
            {label}
            <ArrowUpRight />
          </Link>
        ))}
        {!hits.length && <p role="status">No matching pages or tools.</p>}
      </div>
    </div>
  );
}
