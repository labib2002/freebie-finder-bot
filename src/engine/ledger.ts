import { eq, inArray, isNull, like, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Giveaway, type NewGiveaway, deliveries, giveawayKeys, giveaways } from "../db/schema.ts";
import { phoneLinks } from "../format.ts";
import { DAY, HOUR } from "./clock.ts";
import { storeLink, titleKey } from "./identity.ts";
import { type Merged, onePerEdition } from "./merge.ts";
import { TIERS, type SourceId } from "./types.ts";
import { ratingOf, tierOf } from "./verdict.ts";

/** A listing that comes back within this time is the same giveaway, not a new one. */
const REOPEN_WITHIN = 3 * DAY;

export interface Recorded {
  opened: Giveaway[];
  /** Judged better than before, so people who skipped it may want it now. */
  raised: Giveaway[];
  /** The deadline changed. */
  moved: Giveaway[];
  /** The direct link for a phone became known. */
  linked: Giveaway[];
  /** Listings that could not be stored. They never hold up the others. */
  problems: string[];
}

const union = <T>(a: T[], b: T[]) => [...new Set([...a, ...b])];
const time = (date: Date | null) => date?.getTime() ?? 0;

export async function record(db: Db, findings: Merged[], now: Date): Promise<Recorded> {
  const result: Recorded = { opened: [], raised: [], moved: [], linked: [], problems: [] };
  for (const item of findings) {
    try {
      await recordOne(db, item, now, result);
    } catch (error) {
      result.problems.push(`${item.title}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return result;
}

const onTheWeb = (url: string) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);

async function recordOne(db: Db, found: Merged, now: Date, result: Recorded): Promise<void> {
  if (!found.title.trim() || !onTheWeb(found.url)) throw new Error("no usable title or link");
  const item = found.imageUrl && !onTheWeb(found.imageUrl) ? { ...found, imageUrl: null } : found;
  const known = await findByKeys(db, item.keys);
  const [current, ...twins] = known
    .filter((g) => !g.endedAt)
    .sort((a, b) => Number(b.official) - Number(a.official) || a.id - b.id);

  if (current) {
    let target = current;
    for (const twin of twins) target = await absorb(db, target, twin, now);
    note(result, target, await update(db, target.id, refreshed(target, item, now), item.keys));
    return;
  }

  if (item.endsAt && item.endsAt <= now) return;
  const last = known.sort((a, b) => time(b.endedAt) - time(a.endedAt))[0];
  if (last && now.getTime() - time(last.endedAt) < REOPEN_WITHIN) {
    if (endedByStore(last, now) && !item.official) return;
    const revived = { ...refreshed({ ...last, endsAt: null, endsExact: false }, item, now), endedAt: null };
    note(result, last, await update(db, last.id, revived, item.keys));
    return;
  }
  result.opened.push(await open(db, item, last ?? null, now));
}

/** The store's own exact deadline has passed. An aggregator that still lists the game is late. */
const endedByStore = (g: Giveaway, now: Date) => g.official && g.endsExact && g.endsAt !== null && g.endsAt <= now;

function note(result: Recorded, previous: Giveaway, next: Giveaway) {
  if (TIERS.indexOf(next.tier) < TIERS.indexOf(previous.tier)) result.raised.push(next);
  if (Math.abs(time(next.endsAt) - time(previous.endsAt)) >= HOUR || previous.endedAt) result.moved.push(next);
  if (phoneLinks(next).length > phoneLinks(previous).length) result.linked.push(next);
}

async function findByKeys(db: Db, keys: string[]): Promise<Giveaway[]> {
  const ids = db.select({ id: giveawayKeys.giveawayId }).from(giveawayKeys).where(inArray(giveawayKeys.key, keys));
  return db.select().from(giveaways).where(inArray(giveaways.id, ids));
}

function refreshed(current: Giveaway, item: Merged, now: Date): Partial<NewGiveaway> {
  const keepDeadline = !item.endsAt || (current.endsExact && !item.endsExact);
  const rating = item.rating ?? ratingOf(current);
  const priceCents = item.priceOfficial ? item.priceCents : (current.priceCents ?? item.priceCents);
  const official = current.official || item.official;
  return {
    title: item.official ? item.title : current.title,
    titleKey: item.official ? titleKey(item.title) : current.titleKey,
    platforms: union(current.platforms, item.platforms),
    url: item.official || linkQuality(item.url) > linkQuality(current.url) ? item.url : current.url,
    offers: onePerEdition([...(item.offers ?? []), ...(current.offers ?? [])]),
    pages: onePerEdition([...(item.pages ?? []), ...(current.pages ?? [])]),
    official,
    sources: union(current.sources, item.sources),
    via: current.via ?? item.via,
    priceCents,
    priceOfficial: current.priceOfficial || item.priceOfficial,
    imageUrl: item.official ? (item.imageUrl ?? current.imageUrl) : (current.imageUrl ?? item.imageUrl),
    blurb: current.blurb ?? item.blurb,
    startsAt: current.startsAt ?? item.startsAt,
    endsAt: keepDeadline ? current.endsAt : item.endsAt,
    endsExact: keepDeadline ? current.endsExact : item.endsExact,
    steamAppId: current.steamAppId ?? item.steamAppId,
    ratingPercent: rating?.percent ?? null,
    ratingCount: rating?.count ?? null,
    tier: tierOf({ store: current.store, official, priceCents, rating }),
    lastSeenAt: now,
  };
}

/** A product page beats a shop's front page, which beats an aggregator's redirect. */
const linkQuality = (url: string) => {
  const link = storeLink(url);
  return link ? (link.ref ? 2 : 1) : 0;
};

async function update(db: Db, id: number, patch: Partial<NewGiveaway>, keys: string[]): Promise<Giveaway> {
  const [row] = await db.update(giveaways).set(patch).where(eq(giveaways.id, id)).returning();
  await addKeys(db, id, keys);
  return row;
}

async function addKeys(db: Db, giveawayId: number, keys: string[]) {
  if (!keys.length) return;
  await db
    .insert(giveawayKeys)
    .values(keys.map((key) => ({ giveawayId, key })))
    .onConflictDoNothing();
}

async function open(db: Db, item: Merged, previous: Giveaway | null, now: Date): Promise<Giveaway> {
  const key = titleKey(item.title);
  const [row] = await db
    .insert(giveaways)
    .values({
      slug: await freeSlug(db, `${key.replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "").slice(0, 60) || "game"}-${item.store}`),
      store: item.store,
      device: item.device,
      title: item.title,
      titleKey: key,
      platforms: item.platforms,
      url: item.url,
      offers: item.offers,
      pages: item.pages,
      official: item.official,
      sources: item.sources,
      via: item.via,
      priceCents: item.priceCents,
      priceOfficial: item.priceOfficial,
      imageUrl: item.imageUrl,
      blurb: item.blurb,
      startsAt: item.startsAt,
      endsAt: item.endsAt,
      endsExact: item.endsExact,
      steamAppId: item.steamAppId,
      ratingPercent: item.rating?.percent ?? null,
      ratingCount: item.rating?.count ?? null,
      tier: tierOf(item),
      firstSeenAt: now,
      lastSeenAt: now,
      freeBeforeAt: previous?.endedAt ?? null,
    })
    .returning();
  await addKeys(db, row.id, item.keys);
  return row;
}

async function freeSlug(db: Db, base: string): Promise<string> {
  const rows = await db.select({ slug: giveaways.slug }).from(giveaways).where(like(giveaways.slug, `${base}%`));
  const taken = new Set(rows.map((row) => row.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Two rows turned out to be one giveaway: keep the first, with the other's keys and messages. */
async function absorb(db: Db, kept: Giveaway, twin: Giveaway, now: Date): Promise<Giveaway> {
  const keys = await db.select({ key: giveawayKeys.key }).from(giveawayKeys).where(eq(giveawayKeys.giveawayId, twin.id));
  await db.delete(giveawayKeys).where(eq(giveawayKeys.giveawayId, twin.id));
  await addKeys(db, kept.id, keys.map((row) => row.key));
  await db.update(deliveries).set({ giveawayId: kept.id }).where(eq(deliveries.giveawayId, twin.id));
  await db.update(giveaways).set({ endedAt: now }).where(eq(giveaways.id, twin.id));
  const [row] = await db
    .update(giveaways)
    .set({ announcedAt: sql`coalesce(${giveaways.announcedAt}, ${twin.announcedAt?.toISOString() ?? null}::timestamptz)` })
    .where(eq(giveaways.id, kept.id))
    .returning();
  return row;
}

/**
 * Over when the deadline passed, or when the sources that listed it are answering
 * and have not mentioned it for a day. A source that is down proves nothing.
 */
export function isOver(g: Giveaway, answering: ReadonlySet<SourceId>, now: Date): boolean {
  if (g.endsAt && g.endsAt <= now) return true;
  const silent = g.sources.filter((source) => !answering.has(source));
  if (silent.length === g.sources.length) return false;
  // The shop named this end itself, so only the shop can take it back.
  if (g.official && g.endsExact && g.endsAt && silent.some((source) => source !== "gamerpower")) return false;
  return now.getTime() - g.lastSeenAt.getTime() >= (silent.length ? 3 * DAY : DAY);
}

export async function closeFinished(
  db: Db,
  answering: ReadonlySet<SourceId>,
  now: Date,
  takenBack: ReadonlySet<string> = new Set(),
): Promise<Giveaway[]> {
  const live = await db.select().from(giveaways).where(isNull(giveaways.endedAt));
  const closed: Giveaway[] = [];
  for (const g of live.filter((g) => isOver(g, answering, now) || takenBack.has(storeLink(g.url)?.ref ?? ""))) {
    const endedAt = g.endsAt && g.endsAt <= now ? g.endsAt : now;
    const [row] = await db.update(giveaways).set({ endedAt }).where(eq(giveaways.id, g.id)).returning();
    closed.push(row);
  }
  return closed;
}
