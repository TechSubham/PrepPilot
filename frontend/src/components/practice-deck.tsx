"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Mic,
  Route,
} from "lucide-react";
import { landing, resisted, springStep } from "@/lib/motion";
import { Summit } from "./summit";

function Coast() {
  return (
    <svg
      className="summit"
      viewBox="0 0 660 250"
      preserveAspectRatio="xMaxYMax meet"
      aria-hidden="true"
    >
      <circle cx="398" cy="116" r="91" fill="#f3e8bf" />
      <circle cx="398" cy="116" r="81" fill="#fff1cd" />
      <path
        d="M0 181Q98 142 170 162T309 157T526 162T660 133V250H0"
        fill="#91aa98"
      />
      <path d="M0 175H660V250H0" fill="#74a497" />
      <path
        d="M320 182h112m-65 10h59m-83 10h45m-126-14h42m-90 18h102m-190 12h70"
        stroke="#deead7"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M660 139l-77 17-20 16-86 9-19 18-67 5-37 19-62 12-16 15h384"
        fill="#496f61"
      />
      <g fill="#fdf2da" stroke="#584137" strokeWidth="2">
        <path d="M496 173l10-111h29l13 111z" />
        <path d="M499 61h43v6h-43zM508 61V42h25v19z" />
        <path d="M500 42l20-15 20 15z" fill="#ba613f" />
      </g>
      <path d="M505 81h31l3 25h-37zm-5 44h41l3 24h-47z" fill="#c46744" />
      <path d="M520 27v-9m0 26v16" stroke="#584137" strokeWidth="3" />
      <path d="M508 45L278 78l230-21z" fill="#fffae3" opacity=".75" />
      <path d="M660 177Q567 181 533 201T452 231L386 250H660" fill="#324f47" />
      <path
        d="M259 84q8-5 15 5 6-10 15-6m12-22q6-3 11 5 5-9 13-6m73 47q5-5 11 2 5-7 12-5"
        fill="none"
        stroke="#5d6251"
        strokeWidth="2"
      />
    </svg>
  );
}

function Trail() {
  return (
    <svg
      className="summit"
      viewBox="0 0 660 250"
      preserveAspectRatio="xMaxYMax meet"
      aria-hidden="true"
    >
      <circle cx="454" cy="118" r="86" fill="#ffefc1" />
      <path
        d="M0 192L254 99l58 43 41-31 69 38 74-69 94 67 70-48v151H0"
        fill="#ddae6d"
      />
      <path d="M0 190Q117 130 258 159T457 141T660 101v149H0" fill="#b28f57" />
      <path d="M0 155Q150 146 346 179T660 137v113H0" fill="#967042" />
      <path d="M0 241Q111 219 214 227T414 202T660 176v74H0" fill="#715137" />
      <path
        d="M493 116Q358 134 436 145T397 165Q268 172 342 195T373 253"
        fill="none"
        stroke="#f6dca0"
        strokeWidth="11"
      />
      <path
        d="M495 117V43"
        stroke="#634630"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M498 44q22-9 34-2t27 0l-14 18 14 13q-17 5-30-1t-31 1z"
        fill="#b04b2b"
      />
      {[165, 202, 593, 634, 571].map((x, i) => (
        <path
          key={x}
          transform={`translate(${x} ${214 - i * 11}) scale(${i % 2 ? 0.8 : 1})`}
          d="M0 0v-16h-20l12-21h-8l12-19h-6L2-80l12 24H8l12 19h-8l12 21H5V0"
          fill="#5e5030"
        />
      ))}
    </svg>
  );
}

type Drag = {
  id: number;
  x: number;
  y: number;
  width: number;
  origin: number;
  moving: boolean;
  samples: { time: number; x: number }[];
};

export function PracticeDeck({
  paused,
  hasSkills,
}: {
  paused?: { id: string; title: string };
  hasSkills: boolean;
}) {
  const cards = [
    {
      title: paused
        ? "Pick up where you left off."
        : hasSkills
          ? "Welcome back."
          : "Ready to practice?",
      copy:
        paused?.title ??
        (hasSkills
          ? "Practice again or review your latest results."
          : "Start a mock interview to get your first score and feedback."),
      action: paused ? "Resume interview" : "Start mock interview",
      href: paused ? "/interview?id=" + paused.id : "/interview",
      icon: Mic,
      scene: Summit,
    },
    {
      title: "Study from your notes.",
      copy: "Ask a question about a PDF and follow each answer back to the page it came from.",
      action: "Open study library",
      href: "/study",
      icon: BookOpen,
      scene: Coast,
    },
    {
      title: "Plan your next session.",
      copy: "Compare your skills with a job description and turn the gaps into daily practice.",
      action: "View roadmap",
      href: "/roadmap",
      icon: Route,
      scene: Trail,
    },
  ];
  const [current, setCurrent] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const motion = useRef({ position: 0, frame: 0 });
  const drag = useRef<Drag | null>(null);
  const preventClick = useRef(false);
  const last = cards.length - 1;
  useEffect(() => {
    const state = motion.current;
    return () => cancelAnimationFrame(state.frame);
  }, []);
  function paint(position: number) {
    motion.current.position = position;
    if (track.current)
      track.current.style.transform = `translate3d(${-100 * position}%,0,0)`;
  }
  function settle(target: number, velocity = 0) {
    const state = motion.current;
    cancelAnimationFrame(state.frame);
    setCurrent(target);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      paint(target);
      return;
    }
    let time = performance.now();
    let speed = Math.min(4, Math.max(-4, velocity * 1000));
    function step(now: number) {
      const result = springStep(
        state.position,
        speed,
        target,
        Math.max(0, now - time) / 1000,
      );
      speed = result.speed;
      time = now;
      if (
        Math.abs(result.position - target) < 0.0005 &&
        Math.abs(speed) < 0.012
      ) {
        paint(target);
        return;
      }
      paint(result.position);
      state.frame = requestAnimationFrame(step);
    }
    state.frame = requestAnimationFrame(step);
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    preventClick.current = false;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      width: e.currentTarget.getBoundingClientRect().width,
      origin: motion.current.position,
      moving: false,
      samples: [{ time: e.timeStamp, x: e.clientX }],
    };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moving) {
      if (Math.abs(dx) < 5) return;
      if (Math.abs(dx) < Math.abs(e.clientY - d.y)) {
        drag.current = null;
        return;
      }
      cancelAnimationFrame(motion.current.frame);
      d.moving = preventClick.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    d.samples.push({ time: e.timeStamp, x: e.clientX });
    while (d.samples.length > 1 && d.samples[0].time < e.timeStamp - 100)
      d.samples.shift();
    paint(resisted(d.origin - dx / d.width, last));
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moving) return;
    const recent = d.samples[0];
    const duration = e.timeStamp - recent.time;
    const velocity =
      duration > 0 && duration <= 110
        ? (recent.x - e.clientX) / d.width / duration
        : 0;
    const position = motion.current.position;
    // A cancelled gesture or a pull past the boundary always returns to its edge.
    if (e.type !== "pointerup" || position < 0 || position > last) {
      settle(landing(position, 0, last));
    } else settle(landing(position, velocity, last), velocity);
  }
  return (
    <section
      className="practice-deck enter"
      aria-roledescription="carousel"
      aria-label="Practice options"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        settle(
          Math.max(
            0,
            Math.min(last, current + (e.key === "ArrowLeft" ? -1 : 1)),
          ),
        );
      }}
    >
      <div
        className="deck-window"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={(e) => {
          // Touch starts with implicit capture on the child that was pressed.
          // Its handoff to the deck isn't the end of the gesture.
          if (e.target === e.currentTarget) up(e);
        }}
        onClickCapture={(e) => {
          if (preventClick.current && e.detail) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div className="deck-track" ref={track}>
          {cards.map(
            (
              { title, copy, action, href, icon: Icon, scene: Scene },
              index,
            ) => (
              <article
                key={href}
                className="mountain-banner"
                data-scene={index}
                aria-roledescription="slide"
                aria-label={`${index + 1} of ${cards.length}`}
                inert={index !== current}
              >
                <Scene />
                <div>
                  <h2 className="display-text">{title}</h2>
                  <p title={copy}>{copy}</p>
                  <Link href={href} className="action-link" draggable={false}>
                    <Icon />
                    {action}
                    <ArrowRight />
                  </Link>
                </div>
              </article>
            ),
          )}
        </div>
      </div>
      <div className="deck-controls">
        <button
          aria-label="Previous card"
          disabled={!current}
          onClick={() => settle(current - 1)}
        >
          <ChevronLeft />
        </button>
        {cards.map(({ action }, index) => (
          <button
            key={action}
            aria-label={"Show card · " + action}
            aria-current={current === index}
            onClick={() => settle(index)}
          >
            <i />
          </button>
        ))}
        <button
          aria-label="Next card"
          disabled={current === last}
          onClick={() => settle(current + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <span className="sr-only" aria-live="polite">
        {cards[current].title}
      </span>
    </section>
  );
}
