import { config } from "../../../config.ts";
import { database } from "../../../db/client.ts";
import { getHome } from "../../../db/queries.ts";
import type { Giveaway } from "../../../db/schema.ts";
import { GAMERPOWER, STORE_LABEL, claimLinks, foundByGamerPower } from "../../../format.ts";

function publicGiveaway(g: Giveaway) {
  return {
    slug: g.slug,
    title: g.title,
    store: g.store,
    storeLabel: STORE_LABEL[g.store],
    device: g.device,
    platforms: g.platforms,
    url: g.url,
    /** Fastest first. */
    claim: claimLinks(g, config.appUrl),
    via: g.via,
    priceCents: g.priceCents,
    imageUrl: g.imageUrl,
    genres: g.genres ?? [],
    developer: g.developer,
    released: g.released,
    tier: g.tier,
    rating: g.ratingPercent != null && g.ratingCount ? { percent: g.ratingPercent, count: g.ratingCount } : null,
    startsAt: g.startsAt?.toISOString() ?? null,
    endsAt: g.endsAt?.toISOString() ?? null,
    endsExact: g.endsExact,
    firstSeenAt: g.firstSeenAt.toISOString(),
    freeBefore: g.earlier ?? [],
    foundThrough: foundByGamerPower(g) ? GAMERPOWER : null,
  };
}

export async function GET() {
  const home = await getHome(await database(), new Date());
  return Response.json(
    {
      live: home.live.map(publicGiveaway),
      prime: home.prime.map(publicGiveaway),
      upcoming: home.upcoming.map((u) => ({
        title: u.mystery ? null : u.title,
        mystery: u.mystery,
        store: u.store,
        storeLabel: STORE_LABEL[u.store],
        device: u.device,
        url: u.url,
        imageUrl: u.imageUrl,
        startsAt: u.startsAt.toISOString(),
        endsAt: u.endsAt?.toISOString() ?? null,
      })),
      lastCheckedAt: home.lastPassAt?.toISOString() ?? null,
    },
    {
      headers: {
        "access-control-allow-origin": "*",
        "cache-control": "public, s-maxage=300, stale-while-revalidate=3600",
      },
    },
  );
}
