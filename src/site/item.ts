import type { Giveaway } from "../db/schema.ts";
import { gameKey } from "../engine/identity.ts";
import type { Device, EpicOffer, EpicPage, Platform, Rating, Store, Tier } from "../engine/types.ts";
import { ratingOf } from "../engine/verdict.ts";

/** The part of a giveaway the browser needs, with times as epoch milliseconds. */
export interface Item {
  slug: string;
  /** The same for every giveaway of this game at this shop. */
  game: string;
  title: string;
  store: Store;
  device: Device;
  platforms: Platform[];
  url: string;
  offers: EpicOffer[] | null;
  pages: EpicPage[] | null;
  priceCents: number | null;
  imageUrl: string | null;
  blurb: string | null;
  genres: string[];
  rating: Rating | null;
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
    game: gameKey(g),
    title: g.title,
    store: g.store,
    device: g.device,
    platforms: g.platforms,
    url: g.url,
    offers: g.offers,
    pages: g.pages,
    priceCents: g.priceCents && g.priceCents > 0 ? g.priceCents : null,
    imageUrl: g.imageUrl,
    blurb: withBlurb ? g.blurb : null,
    genres: g.genres ?? [],
    rating: ratingOf(g),
    via: g.via,
    tier: g.tier,
    startsAt: g.startsAt?.getTime() ?? null,
    endsAt: g.endsAt?.getTime() ?? null,
    endsExact: g.endsExact,
    firstSeenAt: g.firstSeenAt.getTime(),
    endedAt: g.endedAt?.getTime() ?? null,
  };
}
