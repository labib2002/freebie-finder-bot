import type { Device, Finding, Store } from "./types.ts";

/**
 * Comparable form of a game title. Keeps every script (Japanese, Arabic, Cyrillic)
 * so titles without Latin letters do not all collapse into the same empty key.
 */
export function titleKey(title: string): string {
  return title
    .replace(/[®™©℠]/g, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "")
    .replace(/ /g, "-");
}

export interface StoreLink {
  store: Store;
  /** Identity of the product inside the store, null for home pages and sale pages. */
  ref: string | null;
}

function readable(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

const lastSegment = (path: string) => path.split("/").filter(Boolean).at(-1)?.toLowerCase() ?? null;

export function storeLink(url: string): StoreLink | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = readable(parsed.pathname).replace(/\/+$/, "");
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);

  if (on("steampowered.com")) {
    const match = path.match(/\/(app|sub|bundle)\/(\d+)/);
    if (!match) return { store: "steam", ref: null };
    return { store: "steam", ref: match[1] === "app" ? `steam:${match[2]}` : `steam:${match[1]}/${match[2]}` };
  }
  if (on("epicgames.com")) {
    const match = path.match(/\/(?:p|product|bundles)\/([^/]+)/);
    return { store: "epic", ref: match ? `epic:${match[1].toLowerCase()}` : null };
  }
  if (on("gog.com")) {
    const match = path.match(/\/game\/([^/]+)/);
    return { store: "gog", ref: match ? `gog:${match[1].toLowerCase()}` : null };
  }
  if (on("itch.io")) {
    const owner = host.replace(/\.?itch\.io$/, "");
    const slug = lastSegment(path);
    return { store: "itch", ref: owner && slug ? `itch:${owner}/${slug}` : null };
  }
  if (on("indiegala.com")) {
    const slug = lastSegment(path);
    return { store: "indiegala", ref: host.startsWith("freebies.") && slug ? `indiegala:${slug}` : null };
  }
  if (on("ubisoft.com") || on("ubi.com")) return { store: "ubisoft", ref: null };
  if (on("xbox.com") || on("microsoft.com")) return { store: "xbox", ref: null };
  if (on("playstation.com")) return { store: "playstation", ref: null };
  if (on("nintendo.com")) return { store: "nintendo", ref: null };
  if (on("onstove.com")) return { store: "stove", ref: null };
  if (on("amazon.com") || on("primegaming.com")) return { store: "prime", ref: null };
  return null;
}

export const titleIdentity = (store: Store, device: Device, title: string) =>
  `title:${store}:${device}:${titleKey(title)}`;

/** "home" and "home-a-unique-horror-adventure". Only means the same game where few games are listed. */
export const alike = (a: string, b: string) => a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`);

/** One game in one shop, however often it is given away there. This is what a person has. */
export const gameKey = (g: { store: Store; device: Device; titleKey: string }) => `${g.store}:${g.device}:${g.titleKey}`;

/** Every name this giveaway can be recognised by. Two findings that share one are the same giveaway. */
export function identityKeys(finding: Finding): string[] {
  const keys = [`${finding.source}#${finding.ref}`, titleIdentity(finding.store, finding.device, finding.title)];
  if (finding.store !== "prime") {
    const ref = storeLink(finding.url)?.ref;
    if (ref) keys.push(ref);
    if (finding.store === "steam" && finding.steamAppId) keys.push(`steam:${finding.steamAppId}`);
  }
  return [...new Set(keys)];
}
