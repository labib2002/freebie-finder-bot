import { config } from "../config.ts";
import type { Giveaway, OutgoingMessage } from "../db/schema.ts";
import type { Platform, Store, Upcoming } from "../engine/types.ts";
import { GAMERPOWER, STORE_LABEL, claimText, duration, foundByGamerPower, needsYear, onStore, price } from "../format.ts";
import { artwork } from "../images.ts";

export const TELEGRAM_LIMIT = 4096;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const link = (url: string, text: string) => `<a href="${escapeHtml(url)}">${escapeHtml(text)}</a>`;

const gamerpower = link(GAMERPOWER.url, GAMERPOWER.name);
const someFound = (games: Giveaway[]) => (games.some(foundByGamerPower) ? [`Some of these were found through ${gamerpower}.`] : []);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const clockIn = (timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
const localFormat = clockIn(config.timezone);
const writtenFormat = clockIn("UTC");

interface Local {
  year: number;
  month: number;
  day: number;
  weekday: string;
  hour: number;
  minute: number;
}

function local(date: Date, format = localFormat): Local {
  const parts = Object.fromEntries(format.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday,
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

/** A source that only knows the day wrote it without a time zone, so it is kept as written. */
const deadline = (date: Date, exact: boolean) => local(date, exact ? localFormat : writtenFormat);

const pad = (n: number) => String(n).padStart(2, "0");
const dayMonth = (l: Local, withYear = false) => `${l.day} ${MONTHS[l.month - 1].slice(0, 3)}${withYear ? ` ${l.year}` : ""}`;
const dayName = (l: Local, withYear = false) => `${l.weekday} ${dayMonth(l, withYear)}`;
const far = (date: Date, now: Date) => needsYear(date.getTime(), now.getTime());
const clock = (l: Local) => `${pad(l.hour)}:${pad(l.minute)}`;

function daysApart(a: Local, b: Local): number {
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

/** "today at 18:00", "tomorrow", "on Sat 26 Dec at 18:00". */
function when(date: Date, now: Date, exact: boolean): string {
  const l = deadline(date, exact);
  const days = daysApart(local(now), l);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : `on ${dayName(l, far(date, now))}`;
  return exact ? `${day} at ${clock(l)}` : day;
}

export function isQuietHour(now: Date): boolean {
  const { from, to } = config.quietHours;
  const hour = local(now).hour;
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

const storeName = (store: Store) => (store === "other" ? null : STORE_LABEL[store]);

const MOBILE_NAME: Partial<Record<Platform, string>> = { android: "Android", ios: "iPhone" };

function joinWords(words: string[]): string {
  return words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

function offerLine(g: Giveaway): string {
  const cost = g.priceCents ? ` Normally ${price(g.priceCents)}.` : "";
  if (g.store === "prime") {
    return `Free with Amazon Prime.${g.via ? ` You redeem it on ${escapeHtml(g.via)}.` : ""}${cost}`;
  }
  if (g.store === "other" && g.via) return `Free to keep. You get a key for ${escapeHtml(g.via)}, and the keys can run out.${cost}`;
  const devices =
    g.device === "mobile" ? g.platforms.map((p) => MOBILE_NAME[p]).filter((p): p is string => Boolean(p)) : [];
  const on = devices.length ? ` for ${joinWords(devices)}` : "";
  return `Free to keep${onStore(g.store)}${on}.${cost}`;
}

function endLine(g: Giveaway, now: Date): string {
  if (!g.endsAt) return "No end date given, so claim it soon.";
  const l = deadline(g.endsAt, g.endsExact);
  const day = dayName(l, far(g.endsAt, now));
  if (!g.endsExact) return `Ends on ${day}.`;
  const left = duration(g.endsAt.getTime() - now.getTime());
  return `Ends ${day} at ${clock(l)} ${config.timezoneLabel} time, in ${left}.`;
}

function plainBody(g: Giveaway, now: Date): string {
  const lead = storeName(g.store) ?? "Free to keep";
  const parts = [g.priceCents ? `${lead}, normally ${price(g.priceCents)}.` : `${lead}.`];
  if (g.endsAt && g.endsExact) parts.push(`Ends in ${duration(g.endsAt.getTime() - now.getTime())}.`);
  else if (g.endsAt) parts.push(`Ends on ${dayName(deadline(g.endsAt, false), far(g.endsAt, now))}.`);
  return parts.join(" ");
}

export function announcement(g: Giveaway, now: Date): OutgoingMessage {
  const lines = [`<b>${escapeHtml(g.title)}</b>`, offerLine(g)];
  if (g.ratingPercent != null && g.ratingCount) {
    lines.push(`Rated ${g.ratingPercent}% positive by ${g.ratingCount.toLocaleString("en-US")} players on Steam.`);
  }
  lines.push(endLine(g, now));
  if (g.freeBeforeAt) {
    const l = local(g.freeBeforeAt);
    lines.push(`It was also free in ${MONTHS[l.month - 1]} ${l.year}.`);
  }
  if (foundByGamerPower(g)) lines.push(`Found through ${gamerpower}.`);
  return {
    html: lines.join("\n"),
    photo: g.imageUrl ? artwork(g.imageUrl, 1280) : null,
    button: { text: claimText(g), url: g.url },
    silent: g.tier !== "big" || isQuietHour(now),
    plain: { title: `${g.title} is free`, body: plainBody(g, now), url: g.url },
  };
}

export function ended(g: Giveaway, previous: { messageId: string; hasPhoto: boolean }): OutgoingMessage {
  return {
    html: `<s>${escapeHtml(g.title)}</s>\nThis giveaway has ended.`,
    photo: null,
    button: { text: "See what is free now", url: config.appUrl },
    silent: true,
    plain: { title: `${g.title} has ended`, body: "This giveaway has ended.", url: config.appUrl },
    editMessageId: previous.messageId,
    editHasPhoto: previous.hasPhoto,
  };
}

function listLine(g: Giveaway, details: (string | null)[]): string {
  const name = storeName(g.store);
  const place = name ? `on ${name}` : g.via ? `as a key for ${escapeHtml(g.via)}` : null;
  const parts = [place, ...details].filter((p): p is string => Boolean(p));
  const head = link(g.url, g.title);
  return parts.length ? `${head} ${parts.join(", ")}` : head;
}

const endsDetail = (g: Giveaway, now: Date) => (g.endsAt ? `ends ${when(g.endsAt, now, g.endsExact)}` : null);
const untilDetail = (g: Giveaway, now: Date) =>
  g.endsAt ? `until ${dayMonth(deadline(g.endsAt, g.endsExact), far(g.endsAt, now))}` : null;
const priceDetail = (g: Giveaway) => (g.priceCents ? `normally ${price(g.priceCents)}` : null);

const freeGames = (n: number) => `All ${n} free game${n === 1 ? "" : "s"}`;

function upcomingLine(u: Upcoming, now: Date): string {
  const name = storeName(u.store);
  const what = u.mystery ? "A mystery game" : escapeHtml(u.title);
  return `${what}${name ? ` on ${name}` : ""}, ${when(u.startsAt, now, true)}`;
}

export interface RoundupInput {
  fresh: Giveaway[];
  closing: Giveaway[];
  upcoming: Upcoming[];
  liveCount: number;
}

const GROUP_LINES = 15;

export function roundup({ fresh, closing, upcoming, liveCount }: RoundupInput, now: Date): OutgoingMessage | null {
  if (!fresh.length && !closing.length) return null;
  const groups = [
    { title: "Last chance", lines: closing.map((g) => listLine(g, [endsDetail(g, now)])) },
    {
      title: "Also free",
      lines: fresh.map((g) => listLine(g, [priceDetail(g), untilDetail(g, now)])),
    },
    { title: "Coming up", lines: upcoming.map((u) => upcomingLine(u, now)) },
  ].filter((group) => group.lines.length);

  const day = dayName(local(now));
  const render = (shown: number[]) => {
    const blocks = [`<b>Evening roundup, ${day}</b>`];
    groups.forEach((group, i) => {
      const body = group.lines.slice(0, shown[i]);
      const rest = group.lines.length - shown[i];
      if (rest > 0) body.push(shown[i] ? `and ${rest} more on the site` : `See ${rest} on the site`);
      blocks.push([`<b>${group.title}</b>`, ...body].join("\n"));
    });
    blocks.push([link(config.appUrl, freeGames(liveCount)), ...someFound([...fresh, ...closing])].join("\n"));
    return blocks.join("\n\n");
  };

  const shown = groups.map((group) => Math.min(GROUP_LINES, group.lines.length));
  let html = render(shown);
  while (html.length >= TELEGRAM_LIMIT) {
    const widest = shown.indexOf(Math.max(...shown));
    if (shown[widest] === 0) break;
    shown[widest] -= 1;
    html = render(shown);
  }

  const total = fresh.length + closing.length;
  return {
    html,
    photo: null,
    button: null,
    silent: true,
    plain: {
      title: `Evening roundup, ${day}`,
      body: `${total} game${total === 1 ? "" : "s"} to look at tonight.`,
      url: config.appUrl,
    },
  };
}

/** Keeps the head and tail and drops lines from the end of the middle until the text fits. */
function fit(head: string[], lines: string[], tail: string[]): string {
  const kept = [...lines];
  const render = () => [...head, ...kept, ...tail].join("\n");
  let text = render();
  while (text.length >= TELEGRAM_LIMIT && kept.length) {
    kept.pop();
    text = render();
  }
  return text;
}

/** The answer to /now: the best games first. */
export function freeNow(games: Giveaway[], now: Date): string {
  if (!games.length) {
    return `Nothing is free right now. I will tell you when that changes.\n${link(config.appUrl, "Open the site")}`;
  }
  const lines = games.slice(0, 10).map((g) => listLine(g, [priceDetail(g), endsDetail(g, now)]));
  return fit(["<b>Free right now</b>"], lines, ["", link(config.appUrl, freeGames(games.length)), ...someFound(games.slice(0, 10))]);
}

export function ownerNotice(title: string, lines: string[]): OutgoingMessage {
  return {
    html: fit([`<b>${escapeHtml(title)}</b>`], lines.map(escapeHtml), []),
    photo: null,
    button: null,
    silent: false,
    plain: { title, body: lines.join(" "), url: config.appUrl },
  };
}
