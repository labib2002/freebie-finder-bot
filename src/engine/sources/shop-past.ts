import { DAY } from "../clock.ts";
import { titleKey } from "../identity.ts";
import type { FetchContext, Span } from "../types.ts";
import { withoutPhone } from "./editions.ts";
import { decodeEntities, getText, unexpectedAnswer } from "./http.ts";

/** Past giveaways by titleKey, newest first. */
export type Past = Map<string, Span[]>;

interface Row {
  title: string;
  from: string;
  to: string;
}

/** Two spans of a game that touch are one giveaway that was listed twice, or whose end was moved. */
export function pastOf(rows: Row[]): Past {
  const past: Past = new Map();
  for (const { title, from, to } of [...rows].sort((a, b) => a.from.localeCompare(b.from))) {
    const key = titleKey(title);
    if (!key) continue;
    const [last, ...older] = past.get(key) ?? [];
    if (!last) past.set(key, [{ from, to }]);
    else if (from > last.to) past.set(key, [{ from, to }, last, ...older]);
    else past.set(key, [{ from: last.from, to: to > last.to ? to : last.to }, ...older]);
  }
  return past;
}

/** One page with everything LootScraper ever saw in a shop. */
const PAGES = {
  "epic-phones": ["epic_game_android", "epic_game_ios"],
  steam: ["steam_game"],
  gog: ["gog_game"],
  prime: ["amazon_game"],
} as const;
export type Archive = keyof typeof PAGES;

const HOST = "feed.eikowagenknecht.com";
const FEWEST = 50;
/** The end of a few old entries was never noticed. */
const LONGEST = 730 * DAY;
const ENTRY = /<h2[^>]*>\s*<span[^>]*>([^<]+)<\/span>\s*<span[^>]*>\s*Valid from (\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)\s*<\/span>/g;

export function parseShopPast(html: string): Row[] {
  const rows = [...html.matchAll(ENTRY)].map(([, title, from, to]) => ({ title: withoutPhone(decodeEntities(title)), from, to }));
  if (rows.length < FEWEST) throw unexpectedAnswer(HOST, `only ${rows.length} past giveaways`);
  return rows.filter(({ from, to }) => Date.parse(to) - Date.parse(from) <= LONGEST);
}

export async function askShopPast(ctx: FetchContext, shop: Archive): Promise<Past> {
  const pages = await Promise.all(PAGES[shop].map((page) => getText(ctx, `https://${HOST}/lootscraper_${page}_all.html`)));
  return pastOf(pages.flatMap(parseShopPast));
}
