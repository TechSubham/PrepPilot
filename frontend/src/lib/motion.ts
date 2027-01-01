export function localMinute(stamp: number) {
  const date = new Date(stamp);
  return new Date(stamp - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

export function countdown(ms: number, full: boolean) {
  if (ms <= 0) return "Practice time";
  const seconds = Math.ceil(ms / 1000);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  if (!full && days) return `${days}d ${hours}h`;
  if (!full && hours) return `${hours}h ${minutes}m`;
  const clock = [hours, minutes, seconds % 60].map((n) =>
    String(n).padStart(2, "0"),
  );
  return (days ? days + "d " : "") + clock.slice(full ? 0 : 1).join(":");
}

// Positions are in card widths. Release speed is in widths per millisecond.
export function resisted(position: number, last: number) {
  if (position < 0) return position / 2;
  if (position > last) return last + (position - last) / 2;
  return position;
}

export function landing(position: number, speed: number, last: number) {
  const projected = position + speed * 230;
  return Math.max(0, Math.min(last, Math.round(projected)));
}

// Exact damped spring step. Using elapsed seconds keeps 60 and 120 Hz in sync.
export function springStep(
  position: number,
  speed: number,
  target: number,
  dt: number,
) {
  const x = position - target;
  const decay = Math.exp(-13 * dt);
  const c = Math.cos(10 * dt);
  const s = Math.sin(10 * dt);
  return {
    position: target + decay * (x * c + ((speed + 13 * x) / 10) * s),
    speed: decay * (speed * c - ((13 * speed + 269 * x) / 10) * s),
  };
}
