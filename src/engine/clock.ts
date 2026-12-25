import { config } from "../config.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: config.timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/** Calendar day and hour where the channel's readers live. */
export function localTime(at: Date): { date: string; hour: number } {
  const found = Object.fromEntries(parts.formatToParts(at).map((part) => [part.type, part.value]));
  return { date: `${found.year}-${found.month}-${found.day}`, hour: Number(found.hour) };
}

export const after = (at: Date, ms: number) => new Date(at.getTime() + ms);
export const before = (at: Date, ms: number) => new Date(at.getTime() - ms);
