import type { Giveaway } from "../db/schema.ts";
import type { Device, Platform, Store, Tier } from "../engine/types.ts";

/** The part of a giveaway the browser needs, with times as epoch milliseconds. */
export interface Item {
  slug: string;
  title: string;
  store: Store;
  device: Device;
  platforms: Platform[];
  url: string;
  priceCents: number | null;
  imageUrl: string | null;
  blurb: string | null;
  via: string | null;
  tier: Tier;
  startsAt: number | null;
  endsAt: number | null;
  endsExact: boolean;
  firstSeenAt: number;
  endedAt: number | null;
}

export function toItem(g: Giveaway, withBlurb = false): Item {
  return {
    slug: g.slug,
    title: g.title,
    store: g.store,
    device: g.device,
    platforms: g.platforms,
    url: g.url,
    priceCents: g.priceCents && g.priceCents > 0 ? g.priceCents : null,
    imageUrl: g.imageUrl,
    blurb: withBlurb ? g.blurb : null,
    via: g.via,
    tier: g.tier,
    startsAt: g.startsAt?.getTime() ?? null,
    endsAt: g.endsAt?.getTime() ?? null,
    endsExact: g.endsExact,
    firstSeenAt: g.firstSeenAt.getTime(),
    endedAt: g.endedAt?.getTime() ?? null,
  };
}
