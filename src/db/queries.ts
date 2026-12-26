import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Upcoming } from "../engine/types.ts";
import type { BotIdentity } from "../outlets/types.ts";
import type { Db } from "./client.ts";
import { type Giveaway, type Pass, type SourceHealth, giveaways, passes, sourceHealth, state } from "./schema.ts";

export async function readState<T>(db: Db, key: string): Promise<T | null> {
  const [row] = await db.select({ value: state.value }).from(state).where(eq(state.key, key));
  return (row?.value as T) ?? null;
}

export async function writeState(db: Db, key: string, value: unknown, now: Date): Promise<void> {
  await db
    .insert(state)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: state.key, set: { value, updatedAt: now } });
}

type StoredUpcoming = Omit<Upcoming, "startsAt" | "endsAt"> & { startsAt: string; endsAt: string | null };

export async function readUpcoming(db: Db, now: Date): Promise<Upcoming[]> {
  const stored = (await readState<StoredUpcoming[]>(db, "upcoming")) ?? [];
  return stored
    .map((item) => ({ ...item, startsAt: new Date(item.startsAt), endsAt: item.endsAt ? new Date(item.endsAt) : null }))
    .filter((item) => item.startsAt > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Claimable at this moment, whether or not a pass has closed the expired ones yet. */
export const claimable = (now: Date) =>
  and(isNull(giveaways.endedAt), or(isNull(giveaways.endsAt), gt(giveaways.endsAt, now)));

export interface HomeData {
  /** Free for everyone. Best first: tier, then price. */
  live: Giveaway[];
  /** Needs an Amazon Prime membership. */
  prime: Giveaway[];
  upcoming: Upcoming[];
  /** Ended in the last three days, big and good ones only. */
  justEnded: Giveaway[];
  lastPassAt: Date | null;
  sourcesOk: number;
  sourcesTotal: number;
  bot: BotIdentity | null;
}

const tierRank = sql`case ${giveaways.tier} when 'big' then 0 when 'good' then 1 else 2 end`;
const bestFirst = [tierRank, sql`${giveaways.priceCents} desc nulls last`, desc(giveaways.firstSeenAt)];

export async function getHome(db: Db, now = new Date()): Promise<HomeData> {
  const threeDaysAgo = new Date(now.getTime() - 3 * 86_400_000);
  const open = await db
    .select()
    .from(giveaways)
    .where(claimable(now))
    .orderBy(...bestFirst);
  const justEnded = await db
    .select()
    .from(giveaways)
    .where(and(gt(giveaways.endedAt, threeDaysAgo), inArray(giveaways.tier, ["big", "good"])))
    .orderBy(desc(giveaways.endedAt))
    .limit(6);
  const health = await db.select().from(sourceHealth);
  return {
    live: open.filter((g) => g.store !== "prime"),
    prime: open.filter((g) => g.store === "prime"),
    upcoming: await readUpcoming(db, now),
    justEnded,
    lastPassAt: await lastPassAt(db),
    sourcesOk: health.filter((h) => h.ok).length,
    sourcesTotal: health.length,
    bot: await readState<BotIdentity>(db, "bot"),
  };
}

/** When the list was last brought up to date, even if a later step of that check went wrong. */
export async function lastPassAt(db: Db): Promise<Date | null> {
  const [row] = await db
    .select({ at: passes.finishedAt })
    .from(passes)
    .where(and(isNotNull(passes.finishedAt), sql`${passes.report} @> '{"checked":true}'`))
    .orderBy(desc(passes.startedAt))
    .limit(1);
  return row?.at ?? null;
}

/** When a check last began, whatever became of it. */
export async function lastStartAt(db: Db): Promise<Date | null> {
  const [row] = await db.select({ at: passes.startedAt }).from(passes).orderBy(desc(passes.startedAt)).limit(1);
  return row?.at ?? null;
}

/** The Epic games that fit into one order, best first. */
export const getEpicOrder = (db: Db, now = new Date()): Promise<Giveaway[]> =>
  db
    .select()
    .from(giveaways)
    .where(and(claimable(now), eq(giveaways.store, "epic"), isNotNull(giveaways.offers)))
    .orderBy(...bestFirst);

export interface GiveawayPage {
  giveaway: Giveaway;
  /** Earlier giveaways of the same game in any shop, newest first. */
  history: Giveaway[];
}

export async function getGiveaway(db: Db, slug: string): Promise<GiveawayPage | null> {
  const [giveaway] = await db.select().from(giveaways).where(eq(giveaways.slug, slug));
  if (!giveaway) return null;
  const history = await db
    .select()
    .from(giveaways)
    .where(
      and(
        eq(giveaways.titleKey, giveaway.titleKey),
        ne(giveaways.id, giveaway.id),
        lte(giveaways.endedAt, giveaway.startsAt ?? giveaway.firstSeenAt),
      ),
    )
    .orderBy(desc(giveaways.firstSeenAt))
    .limit(10);
  return { giveaway, history };
}

export interface StatusData {
  sources: SourceHealth[];
  recentPasses: Pass[];
  /** Checks started in the last 24 hours, and how many went well with every source answering. */
  passesToday: { total: number; clean: number };
  liveCount: number;
  knownCount: number;
  lastPassAt: Date | null;
}

export async function getStatus(db: Db, now = new Date()): Promise<StatusData> {
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const sources = await db.select().from(sourceHealth).orderBy(sourceHealth.source);
  const recentPasses = await db.select().from(passes).orderBy(desc(passes.startedAt)).limit(12);
  const [today] = await db
    .select({
      total: count(),
      clean: sql<number>`count(*) filter (where ${passes.ok} and not ${passes.report} @> '{"sources":[{"ok":false}]}')`.mapWith(Number),
    })
    .from(passes)
    .where(gt(passes.startedAt, dayAgo));
  const [live] = await db.select({ n: count() }).from(giveaways).where(claimable(now));
  const [known] = await db.select({ n: count() }).from(giveaways);
  return {
    sources,
    recentPasses,
    passesToday: today,
    liveCount: live.n,
    knownCount: known.n,
    lastPassAt: await lastPassAt(db),
  };
}
