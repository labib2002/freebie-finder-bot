import { duration, needsYear } from "../format.ts";

const DAY = 86_400_000;
const HOUR = 3_600_000;

const DAY_PARTS = { weekday: "short", day: "numeric", month: "short" } as const;
const TIME_PARTS = { hour: "numeric", minute: "2-digit" } as const;

const formats = new Map<string, Intl.DateTimeFormat>();

function write(ms: number, now: number, locale: string, options: Intl.DateTimeFormatOptions): string {
  const wanted = needsYear(ms, now) ? { ...options, year: "numeric" as const } : options;
  const key = `${locale} ${JSON.stringify(wanted)}`;
  let format = formats.get(key);
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat(locale, wanted)));
  return format.format(ms);
}

function visitorLocale(): string {
  const language = typeof navigator !== "undefined" ? navigator.language : "en-GB";
  return language.toLowerCase().startsWith("en") ? language : "en-GB";
}

/** Server output and the first browser render use UTC days, so they always match. */
export function dayUtc(ms: number, now = ms): string {
  return write(ms, now, "en-GB", { ...DAY_PARTS, timeZone: "UTC" });
}

/** A deadline known only by its day: the day the shop named, never moved into the visitor's zone. */
function shopDay(ms: number, now: number, client: boolean): string {
  return client ? write(ms, now, visitorLocale(), { ...DAY_PARTS, timeZone: "UTC" }) : dayUtc(ms, now);
}

/** A moment: in the visitor's zone with the hour once in the browser, the UTC day before that. */
export function moment(ms: number, now: number, client: boolean): string {
  return client ? write(ms, now, visitorLocale(), { ...DAY_PARTS, ...TIME_PARTS }) : dayUtc(ms, now);
}

const utcDate = (ms: number) => Math.floor(ms / DAY);

export interface Deadline {
  /** "20 hours left", "Ends tomorrow", "Ended", "No end date given". */
  left: string;
  /** "Ends Fri 26 Dec, 18:00", or only the day. Empty when there is no end. */
  when: string;
  urgent: boolean;
  ended: boolean;
}

export function deadline(endsAt: number | null, endsExact: boolean, now: number, client: boolean): Deadline {
  if (endsAt === null) return { left: "No end date given", when: "", urgent: false, ended: false };
  if (endsAt <= now) {
    return { left: "Ended", when: `Ended ${endsExact ? moment(endsAt, now, client) : shopDay(endsAt, now, client)}`, urgent: false, ended: true };
  }
  if (!endsExact) {
    const days = utcDate(endsAt) - utcDate(now);
    const left = days <= 0 ? "Ends today" : days === 1 ? "Ends tomorrow" : `${days} days left`;
    return { left, when: `Ends ${shopDay(endsAt, now, client)}`, urgent: days <= 0, ended: false };
  }
  const ms = endsAt - now;
  return { left: `${duration(ms)} left`, when: `Ends ${moment(endsAt, now, client)}`, urgent: ms < 24 * HOUR, ended: false };
}

export function ago(ms: number, now: number): string {
  const passed = now - ms;
  if (passed < 60_000) return "just now";
  if (passed >= DAY && passed < 2 * DAY) return "yesterday";
  return `${duration(passed)} ago`;
}

export function until(ms: number, now: number): string {
  const ahead = ms - now;
  if (ahead < 60_000) return "any moment";
  return `in ${duration(ahead)}`;
}

/** Share of the giveaway's time that has already passed, 0 to 1. */
export function passedShare(item: { startsAt: number | null; firstSeenAt: number; endsAt: number | null }, now: number): number {
  if (item.endsAt === null) return 0;
  if (now >= item.endsAt) return 1;
  const start = Math.min(item.startsAt ?? item.firstSeenAt, now);
  const total = item.endsAt - start;
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, (now - start) / total));
}
