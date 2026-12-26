import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Giveaway, giveaways } from "../db/schema.ts";
import type { Rating } from "./types.ts";
import { TIERS } from "./types.ts";
import { ratingOf, sameGameOnSteam, tierOf } from "./verdict.ts";

export interface Facts {
  appId: number;
  priceCents: number | null;
  rating: Rating | null;
  imageUrl: string | null;
  /** The developer's own description. */
  blurb: string | null;
  genres: string[];
  developer: string | null;
  /** As Steam writes it: "Sep 13, 2021". */
  released: string | null;
}
export type Lookup = (title: string, known: { appId: number | null; priceCents: number | null; phone: boolean }) => Promise<Facts | null>;

const AT_ONCE = 4;
const GENRES = 4;

/** Asks Steam once per giveaway what players think of it and what it normally costs. */
export async function rateNew(
  db: Db,
  lookup: Lookup,
  now: Date,
  late: () => boolean,
  limit = 20,
): Promise<{ raised: Giveaway[]; error: string | null }> {
  const waiting = await db
    .select()
    .from(giveaways)
    .where(and(isNull(giveaways.endedAt), isNull(giveaways.ratedAt)))
    .orderBy(sql`case ${giveaways.tier} when 'big' then 0 when 'good' then 1 else 2 end`, sql`${giveaways.priceCents} desc nulls last`, desc(giveaways.id))
    .limit(limit);
  const raised: Giveaway[] = [];
  let error: string | null = null;
  for (let i = 0; i < waiting.length && !late(); i += AT_ONCE) {
    const batch = await Promise.allSettled(
      waiting.slice(i, i + AT_ONCE).map(async (g) => {
        const known = { appId: g.steamAppId, priceCents: g.priceCents, phone: g.device === "mobile" };
        return apply(db, g, await lookup(g.title, known), now);
      }),
    );
    for (const outcome of batch) if (outcome.status === "fulfilled" && outcome.value) raised.push(outcome.value);
    const failures = batch.filter((outcome) => outcome.status === "rejected");
    if (failures.length) error = failures[0].reason instanceof Error ? failures[0].reason.message : String(failures[0].reason);
    if (failures.length === batch.length) break;
  }
  return { raised, error };
}

/** Returns the giveaway when it turned out better than first judged. */
async function apply(db: Db, g: Giveaway, found: Facts | null, now: Date): Promise<Giveaway | null> {
  const facts = found && sameGameOnSteam(g.store, g.priceCents, found.priceCents, g.device === "mobile") ? found : null;
  const rating = facts?.rating ?? ratingOf(g);
  const keepPrice = g.priceOfficial || g.device !== "pc";
  const priceCents = keepPrice ? g.priceCents : (facts?.priceCents ?? g.priceCents);
  const tier = tierOf({ store: g.store, official: g.official, priceCents, rating });
  const [row] = await db
    .update(giveaways)
    .set({
      steamAppId: facts?.appId ?? g.steamAppId,
      priceCents,
      ratingPercent: rating?.percent ?? null,
      ratingCount: rating?.count ?? null,
      imageUrl: g.imageUrl ?? facts?.imageUrl ?? null,
      // For a key, the aggregator's text says what it takes to get one.
      blurb: g.store === "other" ? g.blurb : (facts?.blurb ?? g.blurb),
      genres: facts?.genres.length ? facts.genres.slice(0, GENRES) : g.genres,
      developer: facts?.developer ?? g.developer,
      released: facts?.released ?? g.released,
      tier,
      ratedAt: now,
    })
    .where(eq(giveaways.id, g.id))
    .returning();
  return TIERS.indexOf(tier) < TIERS.indexOf(g.tier) ? row : null;
}
