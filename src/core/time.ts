// Times are stored as UTC instants (`2026-12-06T14:45:32Z`) and read on the local clock: the
// timezone of the process, which is the system's unless `TZ` is set. Everything the CLI, the MCP
// server and the dashboard server show, or cut into days, goes through here. What the browser
// formats (assets/static/relative-time.js) follows the browser's own timezone.
import { formatIsoZ, parseToUtc } from "./models";

const pad = (n: number): string => String(n).padStart(2, "0");

const datePart = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const timePart = (d: Date, seconds: boolean): string =>
  `${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ""}`;

// A stored value without a zone is UTC, as devcoach has always stored it (models.parseToUtc).
function readable(instant: string | Date): Date | null {
  try {
    return parseToUtc(instant);
  } catch {
    return null;
  }
}

/** How far the local clock is from UTC at `date`: `+01:00`, `-05:00`, `+14:00`. */
export function utcOffset(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const abs = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** The local calendar date of a stored instant: `2026-12-06`. An unreadable value comes back as is. */
export function localDate(instant: string): string {
  const date = readable(instant);
  return date ? datePart(date) : instant;
}

/**
 * A stored instant on the local clock, saying whose clock it is: `2026-12-06 00:30 +01:00`
 * (`seconds` adds them). An unreadable value comes back as is.
 */
export function localDateTime(instant: string, { seconds = false } = {}): string {
  const date = readable(instant);
  return date ? `${datePart(date)} ${timePart(date, seconds)} ${utcOffset(date)}` : instant;
}

/**
 * A stored instant in ISO 8601 on the local clock, with its offset: `2026-12-06T00:30:00+01:00`.
 * The same instant as the stored `2026-12-05T23:30:00Z`, written so that its date is the user's:
 * what the agent reads. An unreadable value comes back as is.
 */
export function localIso(instant: string | Date): string {
  const date = readable(instant);
  return date ? `${datePart(date)}T${timePart(date, true)}${utcOffset(date)}` : String(instant);
}

/** The IANA name of the local timezone (`Europe/Rome`); null when the system names none. */
export function localZone(): string | null {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && zone !== "Etc/Unknown" ? zone : null;
}

/**
 * The local clock, for a model that has none: `now` in ISO 8601 with the UTC offset
 * (`2026-12-06T00:30:12+01:00`) and the zone's name.
 */
export function localClock(now = new Date()): { now: string; zone: string | null } {
  return { now: localIso(now), zone: localZone() };
}

/**
 * The first instant of the local day `days` after the one holding `date` (0 = that day). Calendar
 * arithmetic, not 24-hour steps: a day of 23 or 25 hours (a DST change) is still one day.
 */
export function startOfLocalDay(date: Date, days = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Where the last `days` local calendar days begin, today included (1 = today's local midnight). */
export function lastLocalDays(days: number, now = new Date()): Date {
  return startOfLocalDay(now, 1 - days);
}

// ── Date filters (`date_from` / `date_to`) ───────────────────────────────────

// `YYYY-MM-DD`, then optionally `THH:MM[:SS[.fff]]` (or a space before the time) and `Z` / `±HH:MM`.
const BOUND =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/i;

/**
 * A date filter's value as an instant, or null when it is no real date. A date alone is the start
 * of that local day; a date-time with `Z` or an offset is that instant; one without is local time.
 */
function parseBound(value: string): { at: Date; dateOnly: boolean } | null {
  const m = BOUND.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", s = "00", zone] = m;
  const wall = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  // February 30th or 24:00 roll over to another wall clock (or none): nobody meant that date.
  const asUtc = new Date(`${wall}Z`);
  if (Number.isNaN(asUtc.getTime()) || asUtc.toISOString().slice(0, 19) !== wall) return null;
  if (zone) return { at: new Date(`${wall}${zone.toUpperCase()}`), dateOnly: false };
  const at = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return { at, dateOnly: m[4] === undefined };
}

/** Whether a `date_from` / `date_to` value reads as a date or a date-time. */
export function isDateBound(value: string): boolean {
  return parseBound(value) !== null;
}

/** The first stored timestamp a `date_from` keeps, in the stored shape; null when unreadable. */
export function rangeStart(value: string): string | null {
  const bound = parseBound(value);
  return bound && formatIsoZ(bound.at);
}

/**
 * The first stored timestamp a `date_to` drops, in the stored shape: the next local midnight after
 * a date, the second after a date-time (stored times are whole seconds, so the bound itself stays
 * in). Null when unreadable.
 */
export function rangeEnd(value: string): string | null {
  const bound = parseBound(value);
  if (!bound) return null;
  const end = bound.dateOnly
    ? startOfLocalDay(bound.at, 1)
    : new Date(Math.floor(bound.at.getTime() / 1000) * 1000 + 1000);
  return formatIsoZ(end);
}
