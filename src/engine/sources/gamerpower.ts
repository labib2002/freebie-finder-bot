import { z } from "zod";
import { SOURCE_LABEL, STORE_LABEL } from "../../format.ts";
import type { Device, Finding, Platform, Source, Store } from "../types.ts";
import { decodeEntities, dollarsToCents, getJson } from "./http.ts";

const URL_GIVEAWAYS = "https://www.gamerpower.com/api/giveaways";
const MINIMUM_ENTRIES = 5;

export const gamerpowerAnswer = z.array(
  z.object({
    id: z.number(),
    title: z.string(),
    worth: z.string().nullish(),
    image: z.string().nullish(),
    description: z.string().nullish(),
    open_giveaway_url: z.string(),
    published_date: z.string().nullish(),
    type: z.string(),
    platforms: z.string(),
    end_date: z.string().nullish(),
    status: z.string().nullish(),
  }),
);
export type GamerpowerAnswer = z.infer<typeof gamerpowerAnswer>;

/** Another website hands out keys that are redeemed in the shop, until they run out. */
const HANDS_OUT_KEYS = /\bkeys?\s+giveaway$/i;
const NOT_A_FULL_GAME = /\b(playtest|beta|demo|alpha)\b/i;

/** "Dwarven Realms (Steam) Key Giveaway" to { title: "Dwarven Realms", tag: "Steam" }. */
export function cleanGiveawayTitle(raw: string): { title: string; tag: string | null } {
  let title = decodeEntities(raw).trim().replace(/\s+Giveaway$/i, "");
  title = title.replace(/\s+(?:Steam\s+)?(?:Key|DLC)$/i, "");
  const tag = title.match(/\s*\(([^)]+)\)$/);
  if (tag) title = title.slice(0, tag.index).trim();
  return { title, tag: tag ? tag[1].trim() : null };
}

const TAG_STORES: [RegExp, Store][] = [
  [/^epic/i, "epic"],
  [/^steam$/i, "steam"],
  [/^gog/i, "gog"],
  [/^itch\.?io$/i, "itch"],
  [/^indie\s*gala$/i, "indiegala"],
  [/^stove$/i, "stove"],
  [/^ubisoft/i, "ubisoft"],
  [/^(xbox|microsoft)/i, "xbox"],
  [/^(ps\d|playstation)/i, "playstation"],
  [/^(nintendo|switch)/i, "nintendo"],
  [/^(rift|oculus|meta)/i, "other"],
];

const PLATFORM_STORES: [RegExp, Store][] = [
  [/^epic games store$/i, "epic"],
  [/^steam$/i, "steam"],
  [/^gog$/i, "gog"],
  [/^itch\.io$/i, "itch"],
  [/^ubisoft/i, "ubisoft"],
  [/^xbox/i, "xbox"],
  [/^playstation/i, "playstation"],
  [/^nintendo/i, "nintendo"],
];

const PLATFORM_NAMES: [RegExp, Platform][] = [
  [/^pc$/i, "windows"],
  [/^android$/i, "android"],
  [/^ios$/i, "ios"],
  [/^vr$/i, "vr"],
  [/^xbox/i, "xbox"],
  [/^playstation/i, "playstation"],
  [/^nintendo switch/i, "switch"],
];

const listed = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

const firstMatch = <T>(table: [RegExp, T][], values: string[]): T | null => {
  for (const value of values) {
    const found = table.find(([pattern]) => pattern.test(value));
    if (found) return found[1];
  }
  return null;
};

export function giveawayStore(tag: string | null, platforms: string): Store {
  return (tag ? firstMatch(TAG_STORES, [tag]) : null) ?? firstMatch(PLATFORM_STORES, listed(platforms)) ?? "other";
}

function devicePlatforms(platforms: string): { device: Device; platforms: Platform[] } {
  const names = listed(platforms);
  const found = [...new Set(names.map((name) => firstMatch(PLATFORM_NAMES, [name])).filter((p) => p !== null))];
  const pc = found.includes("windows") || found.includes("vr") || names.some((name) => /drm-free/i.test(name));
  if (pc) return { device: "pc", platforms: found.filter((p) => ["windows", "mac", "linux", "vr"].includes(p)) };
  const mobile = found.filter((p) => p === "android" || p === "ios");
  if (mobile.length > 0) return { device: "mobile", platforms: mobile };
  if (found.length > 0) return { device: "console", platforms: found };
  return { device: "pc", platforms: ["windows"] };
}

/** GamerPower writes dates as "2026-12-26 23:59:00". */
function giveawayDate(text: string | null | undefined): Date | null {
  if (!text || !/^\d{4}-\d{2}-\d{2}/.test(text)) return null;
  const date = new Date(`${text.trim().replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseGamerpower(answer: GamerpowerAnswer, now: Date): Finding[] {
  return answer.flatMap((entry) => {
    if (entry.type !== "Game" || (entry.status && entry.status !== "Active")) return [];
    const { title, tag } = cleanGiveawayTitle(entry.title);
    if (!title || NOT_A_FULL_GAME.test(title) || NOT_A_FULL_GAME.test(tag ?? "")) return [];
    const endsAt = giveawayDate(entry.end_date);
    if (endsAt && endsAt <= now) return [];
    const { device, platforms } = devicePlatforms(entry.platforms);
    const shop = giveawayStore(tag, entry.platforms);
    const isKey = HANDS_OUT_KEYS.test(entry.title.trim());
    const finding: Finding = {
      source: "gamerpower",
      ref: String(entry.id),
      title,
      store: isKey ? "other" : shop,
      device,
      platforms,
      url: entry.open_giveaway_url,
      official: false,
      startsAt: giveawayDate(entry.published_date),
      endsAt,
      endsExact: false,
      priceCents: dollarsToCents(entry.worth),
      imageUrl: entry.image || null,
      blurb: entry.description?.trim() || null,
      steamAppId: null,
      rating: null,
      via: isKey && shop !== "other" ? STORE_LABEL[shop] : null,
    };
    return [finding];
  });
}

export const gamerpower: Source = {
  id: "gamerpower",
  label: SOURCE_LABEL.gamerpower,
  official: false,
  async collect(ctx) {
    const answer = await getJson(ctx, URL_GIVEAWAYS, gamerpowerAnswer);
    if (answer.length < MINIMUM_ENTRIES) {
      throw new Error(`gamerpower.com listed only ${answer.length} giveaways, expected at least ${MINIMUM_ENTRIES}`);
    }
    return { findings: parseGamerpower(answer, ctx.now), upcoming: [] };
  },
};
