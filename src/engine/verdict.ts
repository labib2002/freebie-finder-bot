import type { Giveaway, Subscriber } from "../db/schema.ts";
import type { Rating, Store, Tier } from "./types.ts";

export const ratingOf = (g: Pick<Giveaway, "ratingPercent" | "ratingCount">): Rating | null =>
  g.ratingPercent !== null && g.ratingCount !== null ? { percent: g.ratingPercent, count: g.ratingCount } : null;

const MAJOR = new Set<Store>(["epic", "steam", "gog", "prime", "ubisoft", "xbox", "playstation", "nintendo"]);

export const isMajor = (store: Store) => MAJOR.has(store);

export interface VerdictInput {
  store: Store;
  /** The store itself is giving it away, so somebody picked this game. */
  official: boolean;
  priceCents: number | null;
  rating: Rating | null;
}

/**
 * big: worth interrupting people for.
 * good: worth its own message, without a sound.
 * small: one line in the evening roundup.
 */
export function tierOf({ store, official, priceCents, rating }: VerdictInput): Tier {
  const cents = priceCents ?? 0;
  const judged = rating !== null && rating.count >= 50;
  const liked = judged && rating.percent >= 70;
  const disliked = judged && rating.percent < 50;
  const beloved = judged && rating.count >= 5000 && rating.percent >= 85;

  if (!isMajor(store)) return liked && rating.count >= 500 ? "good" : "small";
  if (disliked) return "small";
  if (cents >= 2000 && (liked || (official && !judged))) return "big";
  if (cents >= 500 && beloved) return "big";
  if (official || liked || (cents >= 1500 && !judged)) return "good";
  return "small";
}

export function wants(subscriber: Subscriber, g: Giveaway): boolean {
  if (subscriber.pausedAt || subscriber.goneAt) return false;
  if (subscriber.stores && !subscriber.stores.includes(g.store)) return false;
  if (subscriber.level === "all") return true;
  return subscriber.level === "good" ? g.tier !== "small" : g.tier === "big";
}

/** Phone editions are cheaper: for 23 past giveaways, Steam asked 1.3 to 4.8 times the price that Epic asks on phones. */
export function priceFits(claimedCents: number, steamCents: number, phone: boolean): boolean {
  const ratio = steamCents / claimedCents;
  return phone ? ratio >= 0.8 && ratio <= 6 : ratio >= 0.4 && ratio <= 2.5;
}

/** Unrelated games share titles, so the price has to agree. Small stores get no benefit of the doubt. */
export function sameGameOnSteam(store: Store, claimedCents: number | null, steamCents: number | null, phone = false): boolean {
  return claimedCents && steamCents ? priceFits(claimedCents, steamCents, phone) : isMajor(store);
}
