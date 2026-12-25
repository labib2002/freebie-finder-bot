import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Giveaway, claims, giveaways } from "../db/schema.ts";
import { gameKey } from "../engine/identity.ts";
import type { Owned } from "./api.ts";

/** The most games one person can have. */
export const MOST_GAMES = 5000;

export async function ownedBy(db: Db, personId: number): Promise<Owned[]> {
  const rows = await db
    .select({ claim: claims, giveaway: giveaways })
    .from(claims)
    .innerJoin(giveaways, eq(giveaways.id, claims.giveawayId))
    .where(eq(claims.personId, personId))
    .orderBy(desc(claims.claimedAt));
  return rows.map(({ claim, giveaway }) => ({
    game: claim.game,
    slug: giveaway.slug,
    title: giveaway.title,
    store: giveaway.store,
    device: giveaway.device,
    priceCents: giveaway.priceCents,
    imageUrl: giveaway.imageUrl,
    at: claim.claimedAt.getTime(),
  }));
}

export async function addGames(db: Db, personId: number, list: { giveaway: Giveaway; at: Date }[]): Promise<void> {
  const byGame = new Map<string, { giveaway: Giveaway; at: Date }>();
  for (const item of list) {
    const game = gameKey(item.giveaway);
    const seen = byGame.get(game);
    if (!seen || item.at < seen.at) byGame.set(game, item);
  }
  if (!byGame.size) return;
  const games = [...byGame.keys()];
  const known = new Set<string>();
  for (let i = 0; i < games.length; i += 1000) {
    const rows = await db
      .select({ game: claims.game })
      .from(claims)
      .where(and(eq(claims.personId, personId), inArray(claims.game, games.slice(i, i + 1000))));
    rows.forEach((row) => known.add(row.game));
  }
  const [{ n }] = await db.select({ n: count() }).from(claims).where(eq(claims.personId, personId));
  const room = Math.max(0, MOST_GAMES - n);
  const fresh = games.filter((game) => !known.has(game)).slice(0, room);
  const keep = new Set([...games.filter((game) => known.has(game)), ...fresh]);
  const values = [...byGame]
    .filter(([game]) => keep.has(game))
    .map(([game, { giveaway, at }]) => ({ personId, game, giveawayId: giveaway.id, claimedAt: at }));
  for (let i = 0; i < values.length; i += 1000) {
    await db
      .insert(claims)
      .values(values.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: [claims.personId, claims.game],
        set: {
          giveawayId: sql.raw("case when excluded.claimed_at < claims.claimed_at then excluded.giveaway_id else claims.giveaway_id end"),
          claimedAt: sql.raw("least(excluded.claimed_at, claims.claimed_at)"),
        },
      });
  }
}

export async function dropGames(db: Db, personId: number, games: string[]): Promise<void> {
  if (!games.length) return;
  await db.delete(claims).where(and(eq(claims.personId, personId), inArray(claims.game, games)));
}

/** Loads once, then answers from memory. A null person has nothing. */
export async function whoHas(
  db: Db,
  personIds: number[],
  list: Giveaway[],
): Promise<(personId: number | null, g: Giveaway) => boolean> {
  const ids = [...new Set(personIds)];
  const games = [...new Set(list.map(gameKey))];
  const had = new Set<string>();
  if (ids.length && games.length) {
    const rows = await db
      .select({ personId: claims.personId, game: claims.game })
      .from(claims)
      .where(and(inArray(claims.personId, ids), inArray(claims.game, games)));
    rows.forEach((row) => had.add(`${row.personId}\n${row.game}`));
  }
  return (personId, g) => personId !== null && had.has(`${personId}\n${gameKey(g)}`);
}
