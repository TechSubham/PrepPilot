"use client";

import Link from "next/link";
import { CalendarClock, Check, ChevronDown, Mic, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ApiError, errorMessage, request } from "@/lib/account";
import { countdown, localMinute } from "@/lib/motion";

type Booking = { starts_at: string | null; email: string };

const bookingEvent = "preppilot:open-booking";

export function openInterviewBooking() {
  window.dispatchEvent(new Event(bookingEvent));
}

export function PracticeIsland({
  open,
  toggle,
  trigger,
  setEmail,
}: {
  open: boolean;
  toggle: (value: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
  setEmail: (email: string) => void;
}) {
  const [slot, setSlot] = useState<Booking | null>(null);
  const [now, setNow] = useState(0);
  const [editing, setEditing] = useState(false);
  const [time, setTime] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const generation = useRef(0);
  const start = slot?.starts_at ? Date.parse(slot.starts_at) : 0;
  const booked = !!start && start + 3600000 > now;
  const live = booked && !editing;
  const refresh = useCallback(async () => {
    const id = ++generation.current;
    try {
      const next = await request<Booking>("/practice");
      if (generation.current !== id) return;
      setSlot(next);
      setEmail(next.email);
      setNow(Date.now());
      setError("");
    } catch (err) {
      if (generation.current === id) setError(errorMessage(err));
    }
  }, [setEmail]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => void refresh());
    return () => cancelAnimationFrame(frame);
  }, [refresh]);
  useEffect(() => {
    if (open || saving) return;
    function update() {
      void refresh();
    }
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, [refresh, open, saving]);

  useEffect(() => {
    if (!booked) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [booked]);
  useEffect(() => {
    if (!confirmed || !open) return;
    const timer = setTimeout(() => {
      setConfirmed(false);
      toggle(false);
    }, 5500);
    return () => clearTimeout(timer);
  }, [confirmed, open, toggle]);

  function edit() {
    const current = Date.now();
    setNow(current);
    setTime(
      localMinute(
        start > current
          ? start
          : Math.ceil((current + 1800000) / 900000) * 900000,
      ),
    );
    if (slot) setError("");
    setEditing(true);
    setConfirmed(false);
  }
  function show() {
    setConfirmed(false);
    if (booked) {
      setError("");
      setEditing(false);
    } else edit();
    toggle(true);
  }

  // The analyzer is below the fold. Move keyboard focus to the sticky scheduler
  // without scrolling the student's analysis out of view.
  const openFromResults = useEffectEvent(() => {
    trigger.current?.focus({ preventScroll: true });
    if (!open) show();
  });
  useEffect(() => {
    window.addEventListener(bookingEvent, openFromResults);
    return () => window.removeEventListener(bookingEvent, openFromResults);
  }, []);

  function close() {
    toggle(false);
    trigger.current?.focus({ preventScroll: true });
  }
  async function save(next: string | null) {
    if (!slot || saving) return;
    setSaving(true);
    setError("");
    generation.current++;
    try {
      const result = await request<Booking>("/practice", "PATCH", {
        starts_at: next,
        previous: slot.starts_at,
      });
      setSlot(result);
      setNow(Date.now());
      setEditing(false);
      if (next) {
        setConfirmed(true);
        trigger.current?.focus({ preventScroll: true });
      } else close();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await refresh();
        setEditing(false);
      }
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="island-anchor">
      <div className="practice-island" data-open={open} data-live={live}>
        <button
          type="button"
          className="island-toggle"
          aria-controls="practice-slot"
          ref={trigger}
          aria-expanded={open}
          aria-label={
            open
              ? "Close booking"
              : booked
                ? "View booked mock interview"
                : "Book mock interview"
          }
          onClick={open ? close : show}
        >
          {booked ? <i className="slot-signal" /> : <CalendarClock size={16} />}
          <span>{booked ? countdown(start - now, false) : "Book mock"}</span>
          {open ? <X size={16} /> : <ChevronDown size={14} />}
        </button>
        <div
          id="practice-slot"
          inert={!open}
          className="island-body"
          onPointerDown={() => setConfirmed(false)}
          onFocus={() => setConfirmed(false)}
        >
          {!slot ? (
            !error ? (
              <p role="status">Checking your practice time…</p>
            ) : (
              <button type="button" onClick={refresh}>
                Try again
              </button>
            )
          ) : live ? (
            <>
              <p role="status" className="slot-label">
                {confirmed ? (
                  <>
                    <Check size={16} /> Mock interview booked
                  </>
                ) : (
                  <>
                    <Mic size={16} /> Mock interview
                  </>
                )}
              </p>
              <strong role="timer">{countdown(start - now, true)}</strong>
              <time dateTime={slot.starts_at!}>
                {new Date(start).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              <Link className="island-action" href="/interview" onClick={close}>
                Open interview
              </Link>
              <div className="island-options">
                <button type="button" disabled={saving} onClick={edit}>
                  Reschedule
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => save(null)}
                >
                  Cancel booking
                </button>
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const stamp = Date.parse(time);
                if (
                  !Number.isFinite(stamp) ||
                  localMinute(stamp) !== time ||
                  stamp <= Date.now()
                ) {
                  setError("Choose a valid future time.");
                  return;
                }
                void save(new Date(stamp).toISOString());
              }}
            >
              <label htmlFor="practice-time">
                {booked ? "Reschedule" : "Schedule"} a mock interview
              </label>
              <p>
                Personal AI practice ·{" "}
                {Intl.DateTimeFormat().resolvedOptions().timeZone}
              </p>
              <input
                type="datetime-local"
                id="practice-time"
                required
                value={time}
                min={localMinute(now)}
                onChange={(e) => setTime(e.target.value)}
              />
              <button className="island-action" disabled={saving} type="submit">
                {saving
                  ? "Saving…"
                  : booked
                    ? "Save new time"
                    : "Book practice"}
              </button>
              {booked && (
                <button type="button" onClick={() => setEditing(false)}>
                  Back
                </button>
              )}
            </form>
          )}
          {error && (
            <p className="slot-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
