import type { Device, EpicOffer, EpicPage, Platform, SourceId, Store } from "./engine/types.ts";

export const STORE_LABEL: Record<Store, string> = {
  epic: "Epic Games",
  steam: "Steam",
  gog: "GOG",
  prime: "Amazon Prime",
  itch: "itch.io",
  indiegala: "IndieGala",
  ubisoft: "Ubisoft",
  xbox: "Xbox",
  playstation: "PlayStation",
  nintendo: "Nintendo",
  stove: "STOVE",
  other: "Other stores",
};

export const PLATFORM_LABEL: Record<Platform, string> = {
  windows: "Windows",
  mac: "Mac",
  linux: "Linux",
  android: "Android",
  ios: "iPhone and iPad",
  xbox: "Xbox",
  playstation: "PlayStation",
  switch: "Switch",
  vr: "VR",
};

export const SOURCE_LABEL: Record<SourceId, string> = {
  epic: "Epic Games Store",
  steam: "Steam",
  gog: "GOG",
  prime: "Amazon Luna",
  itch: "itch.io",
  egdata: "egdata",
  lootscraper: "LootScraper",
  gamerpower: "GamerPower",
};

interface Place {
  store: Store;
  via: string | null;
}

/** For the middle of a sentence. A shop without a name of its own here is left out. */
export const onStore = (store: Store) => (store === "other" ? "" : ` on ${STORE_LABEL[store]}`);

/** Where a giveaway is, in a few words. */
export function placeText({ store, via }: Place): string {
  if (store !== "other") return STORE_LABEL[store];
  return via ? `Key for ${via}` : "Another store";
}

/** What the claim button says. */
export function claimText({ store, via, device }: Place & { device: Device }): string {
  if (store === "prime") return "Claim with Prime";
  if (store === "epic" && device === "mobile") return "Claim it on your phone";
  if (store !== "other") return `Claim on ${STORE_LABEL[store]}`;
  return via ? `Get a key for ${via}` : "Claim it";
}

/** Epic's own checkout, with these games already in it. */
export const epicOrder = (offers: EpicOffer[]) =>
  `https://store.epicgames.com/purchase?${offers.map(({ namespace, id }) => `offers=1-${namespace}-${id}`).join("&")}`;

export const epicPage = ({ slug }: EpicPage) => `https://store.epicgames.com/en-US/p/${slug}`;

/** Also true while the country is not known, or nobody has looked. */
export const soldIn = ({ notIn }: EpicOffer, country: string | null) => country === null || !notIn?.includes(country);

/** For an order with several games. An iPhone edition would stop the whole order wherever Epic has no iPhone store. */
export const orderedEdition = (offers: EpicOffer[] | null, country: string | null = null) =>
  offers?.find((offer) => offer.platform !== "ios" && soldIn(offer, country)) ?? null;

/** Where Epic sells none of the editions. */
export const closedIn = (offers: EpicOffer[] | null): string[] =>
  (offers?.[0]?.notIn ?? []).filter((country) => offers!.every((offer) => offer.notIn?.includes(country)));

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
export const countryName = (code: string) => countryNames.of(code) ?? code;

export const joinWords = (words: string[]) =>
  words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** "Brazil, Russia and Saudi Arabia", or the first few of them "and 40 more countries". */
export function countriesText(codes: string[], most: number): string {
  const names = codes.map(countryName).sort((a, b) => a.localeCompare(b));
  return names.length <= most + 1 ? joinWords(names) : `${names.slice(0, most).join(", ")} and ${names.length - most} more countries`;
}

export interface Link {
  text: string;
  url: string;
}

const EDITION: Record<EpicOffer["platform"], string> = {
  windows: "Claim on Epic Games",
  android: "Claim for Android",
  ios: "Claim for iPhone",
};

type Claimable = Place & { slug: string; device: Device; url: string; offers: EpicOffer[] | null; pages: EpicPage[] | null };

/** A phone game whose address on Epic is not known yet. All there is until then is Epic's page about its app. */
export const linkPending = (g: Pick<Claimable, "store" | "device" | "offers" | "pages">) =>
  g.store === "epic" && g.device === "mobile" && !g.offers?.length && !g.pages?.length;

const PHONES = ["android", "ios"] as const;

/** One direct link for each phone the game is given away for: into Epic's checkout, or to Epic's page while the order number is unknown. */
export function phoneLinks(g: Pick<Claimable, "device" | "offers" | "pages">): { platform: EpicPage["platform"]; url: string }[] {
  if (g.device !== "mobile") return [];
  return PHONES.flatMap((platform) => {
    const offer = g.offers?.find((o) => o.platform === platform);
    const page = g.pages?.find((p) => p.platform === platform);
    return offer ? [{ platform, url: epicOrder([offer]) }] : page ? [{ platform, url: epicPage(page) }] : [];
  });
}

/** Grows whenever a page becomes known, and again when its order number does. */
export const reach = (g: Pick<Claimable, "device" | "offers" | "pages">) => phoneLinks(g).length + (g.offers?.length ?? 0);

/** Where to claim it, fastest first. `site` is only needed outside our own pages. */
export function claimLinks(g: Claimable, site = ""): Link[] {
  if (linkPending(g)) return [{ text: claimText(g), url: `${site}/g/${g.slug}` }];
  const offers = g.offers ?? [];
  const phones = phoneLinks(g);
  const editions = phones.length ? phones : offers.map((offer) => ({ platform: offer.platform, url: epicOrder([offer]) }));
  if (!editions.length) return [{ text: claimText(g), url: g.url }];
  return [
    ...editions.map(({ platform, url }) => ({ text: EDITION[platform], url })),
    ...(offers.length > 1 ? [{ text: offers.length === 2 ? "Claim both" : "Claim all", url: epicOrder(offers) }] : []),
    ...(offers.length ? [{ text: "Store page", url: g.url }] : []),
  ];
}

/** Their terms ask for a visible link back wherever their listings are shown. */
export const GAMERPOWER = { name: "GamerPower", url: "https://www.gamerpower.com" };

/** itch.io only confirms what GamerPower found, so the credit stays. */
export const foundByGamerPower = ({ sources }: { sources: SourceId[] }) =>
  sources.every((source) => source === "gamerpower" || source === "itch");

export function price(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** A few giveaways run for more than a year. "31 Dec" alone would be read as the next one. */
export const needsYear = (ms: number, now: number) => ms - now > 300 * 86_400_000;

/** "3 days", "20 hours", "12 minutes". Rounds down so a deadline is never overstated. */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const [value, unit] =
    minutes >= 48 * 60
      ? [Math.floor(minutes / 1440), "day"]
      : minutes >= 60
        ? [Math.floor(minutes / 60), "hour"]
        : [minutes, "minute"];
  return `${value} ${unit}${value === 1 ? "" : "s"}`;
}
