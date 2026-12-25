import { SOURCE_LABEL } from "../../format.ts";
import { titleKey } from "../identity.ts";
import type { FetchContext, Finding, Source, SourceResult, Upcoming } from "../types.ts";
import { HttpError, getText, stripTags, unexpectedAnswer } from "./http.ts";

const HOST = "amazongamestudios.com";
const CLAIM_URL = "https://luna.amazon.com/claims/home";
const KEEP_DAYS = 35;
/** The list for a month is out by this day. Still missing means its address or layout changed. */
const LIST_IS_OUT_BY = 10;
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

export const articleUrl = (year: number, month: number) =>
  `https://www.amazongamestudios.com/en-us/news/articles/luna-${MONTHS[month]}-${year}`;

export interface PrimeItem {
  title: string;
  startsAt: Date;
  via: string;
}

function launcher(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("epic")) return "Epic Games";
  if (lower.includes("gog")) return "GOG";
  if (lower.includes("amazon")) return "Amazon Games";
  if (lower.includes("legacy")) return "Legacy Games";
  return text.trim();
}

/** The PC list of one monthly article. `month` is 0 for January. */
export function parsePrimeArticle(html: string, year: number, month: number): PrimeItem[] {
  const intro = html.search(/Prime members can find the following PC titles/i);
  if (intro < 0) throw unexpectedAnswer(HOST, "PC titles list not found");
  const list = html.slice(intro).match(/<ul[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
  if (!list) throw unexpectedAnswer(HOST, "PC titles list not found");
  return [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].flatMap((item) => {
    const match = stripTags(item[1]).match(/^(.+?)\s*\(\s*([A-Za-z]+)\s+(\d{1,2})\s*(?:,\s*([^)]*))?\)$/);
    const itemMonth = match ? MONTHS.indexOf(match[2].toLowerCase()) : -1;
    if (!match || itemMonth < 0) return [];
    const itemYear = year + (itemMonth < month - 6 ? 1 : 0);
    return [
      {
        title: match[1].trim(),
        startsAt: new Date(Date.UTC(itemYear, itemMonth, Number(match[3]), 17)),
        via: launcher(match[4] ?? ""),
      },
    ];
  });
}

function toFinding(item: PrimeItem): Finding {
  return {
    source: "prime",
    ref: titleKey(item.title),
    title: item.title,
    store: "prime",
    device: "pc",
    platforms: ["windows"],
    url: CLAIM_URL,
    official: true,
    startsAt: item.startsAt,
    endsAt: null,
    endsExact: false,
    priceCents: null,
    imageUrl: null,
    blurb: null,
    steamAppId: null,
    rating: null,
    via: item.via || null,
  };
}

function toUpcoming(item: PrimeItem): Upcoming {
  return {
    source: "prime",
    title: item.title,
    mystery: false,
    store: "prime",
    device: "pc",
    startsAt: item.startsAt,
    endsAt: null,
    imageUrl: null,
    url: CLAIM_URL,
  };
}

export function splitPrime(items: PrimeItem[], now: Date): SourceResult {
  const oldest = now.getTime() - KEEP_DAYS * 86_400_000;
  const seen = new Set<string>();
  const unique = items.filter((item) => !seen.has(titleKey(item.title)) && seen.add(titleKey(item.title)));
  return {
    findings: unique.filter((i) => i.startsAt <= now && i.startsAt.getTime() >= oldest).map(toFinding),
    upcoming: unique.filter((i) => i.startsAt > now).map(toUpcoming),
  };
}

async function readArticle(ctx: FetchContext, year: number, month: number): Promise<PrimeItem[]> {
  try {
    return parsePrimeArticle(await getText(ctx, articleUrl(year, month)), year, month);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return [];
    throw error;
  }
}

export const prime: Source = {
  id: "prime",
  label: SOURCE_LABEL.prime,
  official: true,
  async collect(ctx) {
    const year = ctx.now.getUTCFullYear();
    const month = ctx.now.getUTCMonth();
    const [current, previous] = await Promise.all([
      readArticle(ctx, year, month),
      readArticle(ctx, month === 0 ? year - 1 : year, (month + 11) % 12),
    ]);
    if (!current.length && (!previous.length || ctx.now.getUTCDate() >= LIST_IS_OUT_BY)) {
      throw new Error(`${HOST} has no list of Prime games for this month`);
    }
    const items = [...current, ...previous];
    return splitPrime(items, ctx.now);
  },
};
