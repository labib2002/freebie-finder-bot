import { titleKey } from "../identity.ts";
import type { FetchContext, Rating } from "../types.ts";
import { getJson, stripTags } from "./http.ts";
import { parseSearchRows, steamAppDetails, steamSearchAnswer, type SteamRow, type SteamSearchAnswer } from "./steam.ts";

export interface SteamFacts {
  appId: number;
  title: string;
  priceCents: number | null;
  rating: Rating | null;
  imageUrl: string | null;
  /** The developer's own description. */
  blurb: string | null;
}

const searchUrl = (title: string) =>
  `https://store.steampowered.com/search/results/?term=${encodeURIComponent(title)}&start=0&count=10&infinite=1&cc=us&l=english&category1=998`;

export interface Known {
  appId?: number | null;
  priceCents?: number | null;
}

/**
 * Several games can share one name, and a shop may leave out the name of the series ("The Dark Eye: Memoria").
 * Then only the price can tell which is meant, and without a match none is.
 */
export function matchSteamRow(rows: SteamRow[], title: string, { appId, priceCents }: Known = {}): SteamRow | null {
  const known = appId ? rows.find((row) => row.appId === appId) : undefined;
  if (known) return known;
  const key = titleKey(title);
  const sameName = rows.filter((row) => titleKey(row.title) === key);
  if (sameName.length === 1) return sameName[0];
  const samePrice = rows.filter(
    (row) =>
      titleKey(row.title.split(":").at(-1)!) === key &&
      priceCents &&
      row.originalCents &&
      Math.abs(row.originalCents - priceCents) <= priceCents / 10,
  );
  return samePrice.length === 1 ? samePrice[0] : null;
}

/** Facts from the search row alone; the image is the small capsule. */
export function steamFactsFrom(answer: SteamSearchAnswer, title: string, known?: Known): SteamFacts | null {
  const row = matchSteamRow(parseSearchRows(answer), title, known);
  if (!row) return null;
  const { appId, originalCents: priceCents, rating, capsuleUrl: imageUrl } = row;
  return { appId, title: row.title, priceCents, rating, imageUrl, blurb: null };
}

/** Newer apps only have their header art under a hashed path, so ask the app details for it. */
async function storePage(ctx: FetchContext, appId: number): Promise<Partial<SteamFacts>> {
  try {
    const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=english&filters=basic`;
    const data = (await getJson(ctx, url, steamAppDetails))[String(appId)]?.data;
    if (!data) return {};
    return {
      blurb: stripTags(data.short_description ?? "") || null,
      ...(data.header_image ? { imageUrl: data.header_image } : {}),
    };
  } catch {
    return {};
  }
}

/** Price, rating and art from the Steam store for a game found elsewhere. Null when Steam has no such game. */
export async function steamFacts(ctx: FetchContext, title: string, known?: Known): Promise<SteamFacts | null> {
  const facts = steamFactsFrom(await getJson(ctx, searchUrl(title), steamSearchAnswer), title, known);
  return facts && { ...facts, ...(await storePage(ctx, facts.appId)) };
}
