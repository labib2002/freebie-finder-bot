import { config } from "../../config.ts";
import { database } from "../../db/client.ts";
import { getHome } from "../../db/queries.ts";
import type { Giveaway } from "../../db/schema.ts";
import { titleKey } from "../../engine/identity.ts";
import type { Upcoming } from "../../engine/types.ts";
import { claimLinks, onStore } from "../../format.ts";

const HOUR = 3600_000;

const escapeText = (text: string) =>
  text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n|\r/g, "\\n");

/** RFC 5545: lines longer than 75 octets continue on the next line after one space, never inside a character. */
function fold(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    const limit = out.length ? 74 : 75;
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Only for ends known by day. The source wrote that day without a time zone, so it is kept as written. */
const dayStamp = (date: Date) => date.toISOString().slice(0, 10).replace(/-/g, "");

function nextDay(day: string): string {
  const date = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)) + 1));
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}

const host = () => new URL(config.appUrl).hostname;

function giveawayEvent(g: Giveaway, now: Date): string[] {
  const end = g.endsAt!;
  const [{ url }] = claimLinks(g, config.appUrl);
  const when = g.endsExact
    ? [`DTSTART:${stamp(new Date(end.getTime() - HOUR))}`, `DTEND:${stamp(end)}`]
    : [`DTSTART;VALUE=DATE:${dayStamp(end)}`, `DTEND;VALUE=DATE:${nextDay(dayStamp(end))}`];
  return [
    "BEGIN:VEVENT",
    `UID:${g.slug}@${host()}`,
    `DTSTAMP:${stamp(now)}`,
    ...when,
    `SUMMARY:${escapeText(`Last chance: ${g.title} is free${onStore(g.store)}`)}`,
    `DESCRIPTION:${escapeText(`Claim it before the giveaway ends: ${url}`)}`,
    `URL:${url}`,
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
  ];
}

function upcomingEvent(u: Upcoming, now: Date): string[] {
  const name = u.mystery ? "A mystery game" : u.title;
  return [
    "BEGIN:VEVENT",
    `UID:upcoming-${u.store}-${u.startsAt.getTime()}-${titleKey(u.mystery ? "mystery" : u.title)}@${host()}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(u.startsAt)}`,
    `DTEND:${stamp(new Date(u.startsAt.getTime() + HOUR))}`,
    `SUMMARY:${escapeText(`${name} becomes free${onStore(u.store)}`)}`,
    `URL:${u.url}`,
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
  ];
}

export async function GET() {
  const now = new Date();
  const home = await getHome(await database(), now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Freebie Finder//Free games//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Free games",
    ...[...home.live, ...home.prime].filter((g) => g.endsAt).flatMap((g) => giveawayEvent(g, now)),
    ...home.upcoming.flatMap((u) => upcomingEvent(u, now)),
    "END:VCALENDAR",
  ];
  return new Response(`${lines.map(fold).join("\r\n")}\r\n`, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "public, s-maxage=300, stale-while-revalidate=3600",
    },
  });
}
