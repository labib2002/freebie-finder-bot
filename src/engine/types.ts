export const STORES = [
  "epic",
  "steam",
  "gog",
  "prime",
  "itch",
  "indiegala",
  "ubisoft",
  "xbox",
  "playstation",
  "nintendo",
  "stove",
  "other",
] as const;
export type Store = (typeof STORES)[number];
/** What a new subscriber hears about. Prime games need a membership, so people switch them on themselves. */
export const DEFAULT_STORES: Store[] = STORES.filter((store) => store !== "prime");

export const DEVICES = ["pc", "mobile", "console"] as const;
export type Device = (typeof DEVICES)[number];

export const PLATFORMS = [
  "windows",
  "mac",
  "linux",
  "android",
  "ios",
  "xbox",
  "playstation",
  "switch",
  "vr",
] as const;
export type Platform = (typeof PLATFORMS)[number];

export const SOURCE_IDS = [
  "epic",
  "steam",
  "gog",
  "prime",
  "itch",
  "egdata",
  "lootscraper",
  "gamerpower",
] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const TIERS = ["big", "good", "small"] as const;
export type Tier = (typeof TIERS)[number];

export interface Rating {
  percent: number;
  count: number;
}

/** What Epic's checkout needs to put one edition of a game into an order. */
export interface EpicOffer {
  namespace: string;
  id: string;
  platform: "windows" | "android" | "ios";
  /** Two-letter codes of the countries where Epic does not sell it. Missing until somebody has looked. */
  notIn?: string[];
}

/** Epic's own page for one phone edition. Any browser can claim it there. */
export interface EpicPage {
  platform: "android" | "ios";
  slug: string;
}

/** A finished giveaway of the same game, as ISO days. */
export interface Span {
  from: string;
  to: string;
  /** Only when it was in another shop, or for another device, than the giveaway it belongs to. */
  store?: Store;
  device?: Device;
}

/** What one source says about one giveaway that can be claimed now. */
export interface Finding {
  source: SourceId;
  /** Stable id of this giveaway inside the source. */
  ref: string;
  /** Clean game title, without "(Epic Games) Giveaway" style wrapping. */
  title: string;
  store: Store;
  device: Device;
  platforms: Platform[];
  /** Where the player claims it. */
  url: string;
  /** True when the store itself says so, false for aggregators. */
  official: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  /** False when the source only knows the day. */
  endsExact: boolean;
  /** Normal price in US cents, null when unknown or zero. */
  priceCents: number | null;
  imageUrl: string | null;
  blurb: string | null;
  steamAppId: number | null;
  rating: Rating | null;
  /** Where the claim is redeemed when that is not the store itself, e.g. "GOG" for a Prime game or "Steam" for a key. */
  via: string | null;
  /** Only for Epic, and only when every number in it can be ordered. */
  offers?: EpicOffer[];
  /** Only for Epic's phone games. */
  pages?: EpicPage[];
}

/** Announced by a store but not claimable yet. */
export interface Upcoming {
  source: SourceId;
  title: string;
  /** The store has not revealed which game it is. */
  mystery: boolean;
  store: Store;
  device: Device;
  startsAt: Date;
  endsAt: Date | null;
  imageUrl: string | null;
  url: string;
}

export interface SourceResult {
  findings: Finding[];
  upcoming: Upcoming[];
}

export interface FetchContext {
  fetch: typeof fetch;
  now: Date;
}

export interface Source {
  id: SourceId;
  label: string;
  official: boolean;
  /** Throws when the source is unreachable or its shape changed. Never returns a silent empty list for a failure. */
  collect(ctx: FetchContext): Promise<SourceResult>;
}
