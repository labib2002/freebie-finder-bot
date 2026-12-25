import type { Platform, SourceId, Store } from "./engine/types.ts";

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
export function claimText({ store, via }: Place): string {
  if (store === "prime") return "Claim with Prime";
  if (store !== "other") return `Claim on ${STORE_LABEL[store]}`;
  return via ? `Get a key for ${via}` : "Claim it";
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
