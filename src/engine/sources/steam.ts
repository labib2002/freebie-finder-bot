import { z } from "zod";
import { SOURCE_LABEL } from "../../format.ts";
import { DAY, before } from "../clock.ts";
import type { FetchContext, Finding, Platform, Rating, Source } from "../types.ts";
import { decodeEntities, dollarsToCents, getJson, getText, stripTags, unexpectedAnswer } from "./http.ts";

const HOST = "store.steampowered.com";
const SPECIALS_URL =
  "https://store.steampowered.com/search/results/?query=&start=0&count=100&maxprice=free&specials=1&infinite=1&cc=us&l=english&category1=998";
const AGE_COOKIES = "birthtime=0; wants_mature_content=1; lastagecheckage=1-0-1990";

export const steamSearchAnswer = z.object({
  success: z.union([z.literal(1), z.literal(true)]),
  results_html: z.string(),
  total_count: z.number().nullish(),
});
export type SteamSearchAnswer = z.infer<typeof steamSearchAnswer>;

export interface SteamRow {
  appId: number;
  title: string;
  discountPercent: number;
  finalCents: number | null;
  /** Price before the discount, null when the row shows no price. */
  originalCents: number | null;
  rating: Rating | null;
  platforms: Platform[];
  capsuleUrl: string | null;
  /** What its players call it, as Steam numbers, most agreed first. */
  tags: number[];
}

const PLATFORM_CLASSES: Record<string, Platform> = { win: "windows", mac: "mac", linux: "linux" };

export function parseRating(tooltip: string): Rating | null {
  const match = decodeEntities(tooltip).match(/(\d{1,3})% of the ([\d,]+) user reviews/);
  return match ? { percent: Number(match[1]), count: Number(match[2].replace(/,/g, "")) } : null;
}

function parseRow(html: string): SteamRow | null {
  const appId = html.match(/data-ds-appid="(\d+)"/)?.[1];
  const title = html.match(/<span class="title">([\s\S]*?)<\/span>/)?.[1];
  if (!appId || title === undefined) return null;
  const discountPercent = Number(html.match(/data-discount="(\d+)"/)?.[1] ?? 0);
  const final = html.match(/data-price-final="(\d+)"/)?.[1];
  const shownPrice =
    html.match(/discount_original_price">([^<]*)</)?.[1] ??
    (discountPercent === 0 ? html.match(/discount_final_price">([^<]*)</)?.[1] : undefined);
  const tooltip = html.match(/search_review_summary[^>]*data-tooltip-html="([^"]*)"/)?.[1];
  const platforms = [...html.matchAll(/platform_img (\w+)/g)]
    .map((match) => PLATFORM_CLASSES[match[1]])
    .filter((platform) => platform !== undefined);
  return {
    appId: Number(appId),
    title: stripTags(title),
    discountPercent,
    finalCents: final === undefined ? null : Number(final),
    originalCents: dollarsToCents(shownPrice),
    rating: tooltip ? parseRating(tooltip) : null,
    platforms: [...new Set(platforms)],
    capsuleUrl: html.match(/<div class="search_capsule"><img src="([^"]+)"/)?.[1] ?? null,
    tags: (html.match(/data-ds-tagids="\[([\d,]+)\]"/)?.[1] ?? "").split(",").filter(Boolean).map(Number),
  };
}

/** Rows of a Steam search answer. Throws when Steam sent rows we cannot read. */
export function parseSearchRows(answer: SteamSearchAnswer): SteamRow[] {
  const chunks = answer.results_html.split(/(?=<a\s)/).filter((chunk) => chunk.includes("search_result_row"));
  const rows = chunks.map(parseRow).filter((row) => row !== null);
  if (rows.length === 0 && (answer.total_count ?? chunks.length) > 0 && chunks.length > 0) {
    throw unexpectedAnswer(HOST, "search rows not recognised");
  }
  return rows;
}

/** Rows that cost nothing because of a full discount. Partly discounted games also appear in this search. */
export const freeRows = (answer: SteamSearchAnswer) =>
  parseSearchRows(answer).filter((row) => row.discountPercent === 100 && row.finalCents === 0);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(new Date(instant))
      .map((part) => [part.type, Number(part.value)]),
  );
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wall - Math.floor(instant / 1000) * 1000;
}

/** A wall clock time in Los Angeles, as an instant. */
export function pacificTime(year: number, month: number, day: number, hour: number, minute: number): Date {
  const wall = Date.UTC(year, month, day, hour, minute);
  const guess = wall - zoneOffsetMs(wall, "America/Los_Angeles");
  return new Date(wall - zoneOffsetMs(guess, "America/Los_Angeles"));
}

/** Steam leaves the year out. A date of the last few weeks is over, not a year away. */
function withYear(month: number, day: number, hour: number, minute: number, now: Date): Date {
  const year = now.getUTCFullYear();
  const dates = [year - 1, year, year + 1].map((y) => pacificTime(y, month, day, hour, minute));
  return dates.find((date) => date > before(now, 30 * DAY))!;
}

const monthIndex = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase());

export interface Deadline {
  endsAt: Date | null;
  endsExact: boolean;
}

/** Reads "Free to keep when you get it before Jan 4 @ 10:00am" or "Offer ends January 4" from a store page. */
export function steamDeadline(page: string, now: Date): Deadline {
  const text = stripTags(page);
  const exact = text.match(/Free to keep when you get it before ([A-Za-z]+) (\d{1,2}) @ (\d{1,2}):(\d{2})\s*([ap]m)/i);
  if (exact && monthIndex(exact[1]) >= 0) {
    const hour = (Number(exact[3]) % 12) + (exact[5].toLowerCase() === "pm" ? 12 : 0);
    return { endsAt: withYear(monthIndex(exact[1]), Number(exact[2]), hour, Number(exact[4]), now), endsExact: true };
  }
  const day = text.match(/Offer ends ([A-Za-z]+) (\d{1,2})\b/);
  if (day && monthIndex(day[1]) >= 0) {
    return { endsAt: withYear(monthIndex(day[1]), Number(day[2]), 10, 0, now), endsExact: false };
  }
  return { endsAt: null, endsExact: false };
}

export const steamAppDetails = z.record(
  z.string(),
  z.object({
    success: z.boolean(),
    data: z
      .object({
        type: z.string(),
        name: z.string(),
        short_description: z.string().nullish(),
        header_image: z.string().nullish(),
        genres: z.array(z.object({ description: z.string() })).nullish(),
        developers: z.array(z.string()).nullish(),
        release_date: z.object({ coming_soon: z.boolean().nullish(), date: z.string().nullish() }).nullish(),
      })
      .nullish(),
  }),
);
export type SteamAppDetails = z.infer<typeof steamAppDetails>;

/** Null when the row is not a game (DLC, soundtrack) or Steam has no details for it. */
export function steamFinding(row: SteamRow, details: SteamAppDetails, page: string, now: Date): Finding | null {
  const data = details[String(row.appId)]?.data;
  if (!data || data.type !== "game") return null;
  const deadline = steamDeadline(page, now);
  if (deadline.endsAt && deadline.endsAt <= now) return null;
  const blurb = data.short_description ? stripTags(data.short_description) : "";
  return {
    source: "steam",
    ref: String(row.appId),
    title: row.title || data.name,
    store: "steam",
    device: "pc",
    platforms: row.platforms.length > 0 ? row.platforms : ["windows"],
    url: `https://store.steampowered.com/app/${row.appId}/`,
    official: true,
    startsAt: null,
    endsAt: deadline.endsAt,
    endsExact: deadline.endsExact,
    priceCents: row.originalCents,
    imageUrl: data.header_image || row.capsuleUrl,
    blurb: blurb || null,
    steamAppId: row.appId,
    rating: row.rating,
    via: null,
  };
}

async function collectRow(ctx: FetchContext, row: SteamRow): Promise<Finding | null> {
  const details = await getJson(
    ctx,
    `https://store.steampowered.com/api/appdetails?appids=${row.appId}&cc=us&l=english`,
    steamAppDetails,
  );
  if (details[String(row.appId)]?.data?.type !== "game") return null;
  const page = await getText(ctx, `https://store.steampowered.com/app/${row.appId}/?cc=us&l=english`, {
    headers: { cookie: AGE_COOKIES },
  });
  return steamFinding(row, details, page, ctx.now);
}

export const steam: Source = {
  id: "steam",
  label: SOURCE_LABEL.steam,
  official: true,
  async collect(ctx) {
    const rows = freeRows(await getJson(ctx, SPECIALS_URL, steamSearchAnswer));
    const findings = await Promise.all(rows.map((row) => collectRow(ctx, row)));
    return { findings: findings.filter((finding) => finding !== null), upcoming: [] };
  },
};
