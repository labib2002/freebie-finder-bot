import { z } from "zod";
import { titleKey } from "../identity.ts";
import type { Facts } from "../rate.ts";
import type { FetchContext } from "../types.ts";
import { priceFits } from "../verdict.ts";
import { getJson, stripTags } from "./http.ts";
import { parseSearchRows, steamAppDetails, steamSearchAnswer, type SteamRow, type SteamSearchAnswer } from "./steam.ts";

export interface SteamFacts extends Facts {
  title: string;
  tags: number[];
}

const TAGS_URL = "https://store.steampowered.com/tagdata/populartags/english";
export const steamTagsAnswer = z.array(z.object({ tagid: z.number(), name: z.string() })).min(1);

/** True of nearly every game, or about its camera or its sale, not about what kind of game it is. */
const SAYS_LITTLE = new Set(["Indie", "Singleplayer", "2D", "3D", "First-Person", "Third Person", "Colorful", "Free to Play", "Early Access"]);

export type TagNames = () => Promise<ReadonlyMap<number, string>>;

/** Asked when first needed, and once. Without an answer the official genres have to do. */
export function steamTagNames(ctx: FetchContext): TagNames {
  let asked: ReturnType<TagNames> | null = null;
  return () =>
    (asked ??= getJson(ctx, TAGS_URL, steamTagsAnswer).then(
      (tags) => new Map(tags.map(({ tagid, name }) => [tagid, name])),
      () => new Map(),
    ));
}

const searchUrl = (title: string) =>
  `https://store.steampowered.com/search/results/?term=${encodeURIComponent(title)}&start=0&count=10&infinite=1&cc=us&l=english&category1=998`;

export interface Known {
  appId?: number | null;
  priceCents?: number | null;
  /** The price is that of the phone edition. */
  phone?: boolean;
}

/**
 * Several games can share one name, and a shop may leave out the name of the series ("The Dark Eye: Memoria").
 * Then only the price can tell which is meant, and without a match none is.
 */
export function matchSteamRow(rows: SteamRow[], title: string, { appId, priceCents, phone }: Known = {}): SteamRow | null {
  const known = appId ? rows.find((row) => row.appId === appId) : undefined;
  if (known) return known;
  const key = titleKey(title);
  const sameName = rows.filter((row) => titleKey(row.title) === key);
  if (sameName.length === 1) return sameName[0];
  const fits = ({ originalCents }: SteamRow) =>
    priceCents && originalCents && (phone ? priceFits(priceCents, originalCents, true) : Math.abs(originalCents - priceCents) <= priceCents / 10);
  const samePrice = (phone ? sameName : rows.filter((row) => titleKey(row.title.split(":").at(-1)!) === key)).filter(fits);
  return samePrice.length === 1 ? samePrice[0] : null;
}

/** Facts from the search row alone; the image is the small capsule. */
export function steamFactsFrom(answer: SteamSearchAnswer, title: string, known?: Known): SteamFacts | null {
  const row = matchSteamRow(parseSearchRows(answer), title, known);
  if (!row) return null;
  const { appId, title: name, originalCents: priceCents, rating, capsuleUrl: imageUrl, tags } = row;
  return { appId, title: name, priceCents, rating, imageUrl, blurb: null, genres: [], developer: null, released: null, tags };
}

/** Newer apps only have their header art under a hashed path, so ask the app details for it. */
async function storePage(ctx: FetchContext, appId: number): Promise<Partial<SteamFacts>> {
  try {
    const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=english&filters=basic,genres,developers,release_date`;
    const data = (await getJson(ctx, url, steamAppDetails))[String(appId)]?.data;
    if (!data) return {};
    return {
      blurb: stripTags(data.short_description ?? "") || null,
      genres: (data.genres ?? []).map((genre) => genre.description).filter((genre) => genre !== "Free To Play"),
      developer: data.developers?.join(", ") || null,
      released: data.release_date?.coming_soon ? null : data.release_date?.date || null,
      ...(data.header_image ? { imageUrl: data.header_image } : {}),
    };
  } catch {
    return {};
  }
}

/** Price, rating and art from the Steam store for a game found elsewhere. Null when Steam has no such game. */
export async function steamFacts(ctx: FetchContext, title: string, known?: Known, tagNames?: TagNames): Promise<SteamFacts | null> {
  const facts = steamFactsFrom(await getJson(ctx, searchUrl(title), steamSearchAnswer), title, known);
  if (!facts) return null;
  const [page, names] = await Promise.all([storePage(ctx, facts.appId), tagNames?.()]);
  const kinds = facts.tags.map((id) => names?.get(id)).filter((name): name is string => name !== undefined && !SAYS_LITTLE.has(name));
  return { ...facts, ...page, ...(kinds.length ? { genres: kinds } : {}) };
}
