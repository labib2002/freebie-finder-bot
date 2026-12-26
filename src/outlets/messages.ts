import { config } from "../config.ts";
import type { Giveaway, OutgoingMessage } from "../db/schema.ts";
import type { Platform, Store, Upcoming } from "../engine/types.ts";
import {
  GAMERPOWER,
  STORE_LABEL,
  claimLinks,
  closedIn,
  countriesText,
  duration,
  foundByGamerPower,
  joinWords,
  linkPending,
  needsYear,
  onStore,
  orderedEdition,
  phoneLinks,
  price,
} from "../format.ts";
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

/** "Action, Adventure by Arkane Studios (2021)" */
function aboutLine({ genres, developer, released }: Giveaway): string | null {
  const what = genres?.length ? genres.join(", ") : null;
  const by = developer ? `${what ? "by" : "By"} ${developer}` : null;
  const year = released?.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (!what && !by) return null;
  return `<i>${escapeHtml([what, by, year && `(${year})`].filter(Boolean).join(" "))}</i>`;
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

const NAMED_COUNTRIES = 8;

export function announcement(g: Giveaway, now: Date): OutgoingMessage {
  const about = aboutLine(g);
  const lines = [`<b>${escapeHtml(g.title)}</b>`, ...(about ? [about] : []), offerLine(g)];
  if (g.ratingPercent != null && g.ratingCount) {
    lines.push(`Rated ${g.ratingPercent}% positive by ${g.ratingCount.toLocaleString("en-US")} players on Steam.`);
  }
  lines.push(endLine(g, now));
  if (g.freeBeforeAt) {
    const l = local(g.freeBeforeAt);
    lines.push(`It was also free in ${MONTHS[l.month - 1]} ${l.year}, so you may already have it.`);
  }
  const closed = closedIn(g.offers);
  if (closed.length) lines.push(`Not available in ${escapeHtml(countriesText(closed, NAMED_COUNTRIES))}.`);
  if (foundByGamerPower(g)) lines.push(`Found through ${gamerpower}.`);
  const [fastest, ...more] = claimLinks(g, config.appUrl);
  // A browser notification leads to one place only, and we cannot know which phone the reader has.
  const place = phoneLinks(g).length > 1 ? `${config.appUrl}/g/${g.slug}` : fastest.url;
  return {
    html: lines.join("\n"),
    photo: g.imageUrl ? artwork(g.imageUrl, 1280) : null,
    button: fastest,
    ...(more.length ? { more } : {}),
    giveawayId: g.id,
    silent: g.tier !== "big" || isQuietHour(now),
    plain: { title: `${g.title} is free`, body: plainBody(g, now), url: place },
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

function placeOf(g: Giveaway): string | null {
  const name = storeName(g.store);
  return name ? `on ${name}` : g.via ? `as a key for ${escapeHtml(g.via)}` : null;
}

/** One line about one game. The place comes right after the title. */
function plainLine(g: Giveaway, place: string | null, details: (string | null)[]): string {
  const phones = phoneLinks(g).map(({ platform, url }) => link(url, MOBILE_NAME[platform] ?? platform));
  const title = phones.length ? `${escapeHtml(g.title)} for ${joinWords(phones)}` : link(claimLinks(g, config.appUrl)[0].url, g.title);
  const head = place ? `${title} ${place}` : title;
  const rest = details.filter((detail) => detail !== null).join(", ");
  if (!rest) return head;
  return `${head}${place || phones.length ? "," : ""} ${rest}`;
}

const listLine = (g: Giveaway, details: (string | null)[]) => plainLine(g, placeOf(g), details);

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

interface Order {
  games: Giveaway[];
  url: string;
}

/**
 * One order for several Epic games. The link goes through our site: at the moment of the tap it leaves out
 * what is over by then, and what Epic does not sell in the reader's country.
 */
function orderOf(games: Giveaway[]): Order | null {
  const fit = games.filter((g) => orderedEdition(g.offers));
  return fit.length > 1 ? { games: fit, url: `${config.appUrl}/epic?g=${fit.map((g) => g.id).join(".")}` } : null;
}

const countryLine = ({ games }: Order) =>
  games.some((g) => orderedEdition(g.offers)?.notIn?.length) ? ["What Epic does not offer in your country stays out by itself."] : [];

const CHOOSE = `${config.appUrl}/?store=epic#epic`;

const orderText = (order: Order) =>
  [
    `One order claims all ${order.games.length} new games.`,
    ...countryLine(order),
    `Epic refuses the order if you already have one of them. In that case, ${link(CHOOSE, "leave that one out")}.`,
  ].join(" ");

export interface RoundupInput {
  fresh: Giveaway[];
  closing: Giveaway[];
  /** Today's games on Epic Games, also the ones that had a message of their own. */
  epic: Giveaway[];
  upcoming: Upcoming[];
  liveCount: number;
}

const GROUP_LINES = 15;

export function roundup({ fresh, closing, epic, upcoming, liveCount }: RoundupInput, now: Date): OutgoingMessage | null {
  const order = orderOf(epic);
  if (!fresh.length && !closing.length && !order) return null;
  const groups = [
    { title: "Last chance", lines: closing.map((g) => listLine(g, [endsDetail(g, now)])) },
    {
      title: "Also free",
      lines: fresh.map((g) => listLine(g, [priceDetail(g), untilDetail(g, now)])),
    },
    { title: "Epic Games", lines: order ? [orderText(order)] : [] },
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
    button: order ? { text: `Claim all ${order.games.length} on Epic Games`, url: order.url } : null,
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

/** The answer to /now: the best games first, without the `owned` ones this person has. */
export function freeNow(games: Giveaway[], now: Date, owned = 0): string {
  if (!games.length) {
    const why = owned ? "You already have everything that is free right now." : "Nothing is free right now.";
    return `${why} I will tell you when that changes.\n${link(config.appUrl, "Open the site")}`;
  }
  const lines = games.slice(0, 10).map((g) => listLine(g, [priceDetail(g), endsDetail(g, now)]));
  return fit(["<b>Free right now</b>"], lines, [
    "",
    ...(owned ? [`${owned} more you already have, see /mine.`] : []),
    link(config.appUrl, freeGames(games.length + owned)),
    ...someFound(games.slice(0, 10)),
  ]);
}

/** The answer to /epic: what this person can still claim there, in one order where that works. */
export function epicNow(games: Giveaway[], now: Date, owned = 0): { html: string; button: OutgoingMessage["button"] } {
  if (!games.length) {
    const html = owned ? "You already have everything that is free on Epic Games right now." : "Nothing is free on Epic Games right now.";
    return { html, button: null };
  }
  const order = orderOf(games);
  const lines = games.map((g) => plainLine(g, linkPending(g) ? "on your phone" : null, [priceDetail(g), endsDetail(g, now)]));
  const tail = [
    ...(order ? [["Epic refuses the whole order if you already have one of them.", ...countryLine(order)].join(" ")] : []),
    ...someFound(games),
  ];
  return {
    html: fit(["<b>Free on Epic Games</b>"], lines, tail.length ? ["", ...tail] : []),
    button: order ? { text: `Claim all ${order.games.length} at once`, url: order.url } : null,
  };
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
