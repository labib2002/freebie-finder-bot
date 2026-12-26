import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { claimable, readState, readUpcoming, writeState } from "../db/queries.ts";
import { type Giveaway, deliveries, giveaways, subscribers } from "../db/schema.ts";
import { phoneLinks } from "../format.ts";
import { announcement, ended, roundup } from "../outlets/messages.ts";
import { whoHas } from "../people/games.ts";
import { DAY, HOUR, after, before, localTime } from "./clock.ts";
import { type Letter, editable, enqueue } from "./outbox.ts";
import { TIERS } from "./types.ts";
import { wants } from "./verdict.ts";

/** Games beyond these wait for the roundup. The limit for big ones is only there in case a shop's feed goes mad. */
export const POSTS_PER_DAY = { big: 10, good: 6 };
/** If more appear at once something is odd, or it is the first run. The rest follow in the next pass. */
export const POSTS_PER_PASS = 4;
export const ALERTS_PER_PASS = 8;
/** How long a new game may wait for its price and rating before it is announced without them. */
const PATIENCE = HOUR;
/** What began longer ago than this is not news. It matters on the first run and after an outage. */
const NEWS_FOR = 3 * DAY;
/** What was announced this recently is not repeated as "last chance". */
const JUST_SAID = 3 * HOUR;

const publicOutlets = () => [
  ...(config.telegram.channel ? ["channel"] : []),
  ...(config.discordWebhook ? ["discord"] : []),
];

const byWorth = (a: Giveaway, b: Giveaway) =>
  TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || (b.priceCents ?? 0) - (a.priceCents ?? 0) || a.id - b.id;

interface Plan {
  /** Deserve a message of their own. */
  single: Giveaway[];
  roundup: Giveaway[];
  /** Still waiting to be judged. */
  unjudged: Giveaway[];
}

const isNews = (g: Giveaway, now: Date) => (g.startsAt ?? g.firstSeenAt) > before(now, NEWS_FOR);

/** Prime games need a membership, so they never interrupt anyone. */
async function plan(db: Db, now: Date): Promise<Plan> {
  const today = localTime(now).date;
  const recent = await db
    .select({ at: deliveries.createdAt, tier: giveaways.tier })
    .from(deliveries)
    .innerJoin(giveaways, eq(giveaways.id, deliveries.giveawayId))
    .where(and(eq(deliveries.kind, "new"), eq(deliveries.outlet, "channel"), gte(deliveries.createdAt, before(now, DAY))));
  const left = { ...POSTS_PER_DAY };
  for (const row of recent) if (row.tier !== "small" && localTime(row.at).date === today) left[row.tier]--;

  const waiting = await db.select().from(giveaways).where(and(claimable(now), isNull(giveaways.announcedAt)));
  const result: Plan = { single: [], roundup: [], unjudged: [] };
  for (const g of waiting.sort(byWorth)) {
    if (!g.ratedAt && g.firstSeenAt > before(now, PATIENCE)) result.unjudged.push(g);
    else if (g.store !== "prime" && g.tier !== "small" && isNews(g, now) && left[g.tier]-- > 0) result.single.push(g);
    else result.roundup.push(g);
  }
  return result;
}

export async function announceWorthy(db: Db, now: Date): Promise<number> {
  const chosen = (await plan(db, now)).single.slice(0, POSTS_PER_PASS);
  if (!chosen.length) return 0;

  const queued = await enqueue(db, chosen.flatMap((g) => publicOutlets().map((outlet) => letterFor(outlet, g, now))), now);
  await markAnnounced(db, chosen, now);
  return queued;
}

const letterFor = (outlet: string, g: Giveaway, now: Date): Letter => ({
  outlet,
  kind: "new",
  dedupeKey: `new:${g.id}`,
  giveawayId: g.id,
  message: announcement(g, now),
});

const markAnnounced = (db: Db, list: Giveaway[], now: Date) =>
  db
    .update(giveaways)
    .set({ announcedAt: now })
    .where(inArray(giveaways.id, list.map((g) => g.id)));

/** Personal alerts, for games that are new or that turned out better than first judged. Nobody hears about a game they have. */
export async function alertSubscribers(db: Db, candidates: Giveaway[], now: Date): Promise<number> {
  if (!candidates.length) return 0;
  const fresh = await db
    .select()
    .from(giveaways)
    .where(and(claimable(now), inArray(giveaways.id, candidates.map((g) => g.id))));
  const news = fresh.filter((g) => isNews(g, now)).sort(byWorth);
  const readers = await db.select().from(subscribers).where(and(isNull(subscribers.pausedAt), isNull(subscribers.goneAt)));
  const has = await whoHas(db, readers.flatMap((reader) => reader.personId ?? []), news);
  const letters = readers.flatMap((reader) =>
    news
      .filter((g) => wants(reader, g) && !has(reader.personId, g))
      .slice(0, ALERTS_PER_PASS)
      .map((g) => letterFor(`sub:${reader.id}`, g, now)),
  );
  return enqueue(db, letters, now);
}

interface Changes {
  /** The deadline changed. */
  moved: Giveaway[];
  /** A faster way to claim it became known. */
  linked: Giveaway[];
  closed: Giveaway[];
}

/** "android+ios" while there are only pages, "order:android+ios" with the order numbers. */
const waysToClaim = (g: Giveaway) =>
  g.offers?.length ? `order:${g.offers.map((o) => o.platform).join("+")}` : phoneLinks(g).map((phone) => phone.platform).join("+");

/** Keeps public messages true: a new deadline is filled in, an ended giveaway is struck through. Direct links reach personal ones too. */
export async function correctMessages(db: Db, { moved, linked, closed }: Changes, now: Date): Promise<number> {
  const ids = [...moved, ...linked, ...closed].map((g) => g.id);
  if (!ids.length) return 0;
  // Read again, because more may have become known about them since.
  const all = new Map((await db.select().from(giveaways).where(inArray(giveaways.id, ids))).map((g) => [g.id, g]));
  const over = new Set(closed.map((g) => g.id));
  const newLinks = new Set(linked.map((g) => g.id));
  const sent = await editable(db, [...all.keys()], [...newLinks]);
  const letters = sent.flatMap((delivery): Letter[] => {
    const g = all.get(delivery.giveawayId!)!;
    if (!delivery.messageId) return [];
    const hasPhoto = delivery.message.photo !== null;
    const stamp = (g.endedAt ?? g.endsAt)?.toISOString() ?? "open";
    if (over.has(g.id)) {
      const message = ended(g, { messageId: delivery.messageId, hasPhoto });
      return [{ outlet: delivery.outlet, kind: "ended", dedupeKey: `ended:${delivery.id}:${stamp}`, giveawayId: g.id, message }];
    }
    const message = { ...announcement(g, now), editMessageId: delivery.messageId, editHasPhoto: hasPhoto };
    const dedupeKey = newLinks.has(g.id) ? `linked:${delivery.id}:${waysToClaim(g)}` : `update:${delivery.id}:${stamp}`;
    return [{ outlet: delivery.outlet, kind: "update", dedupeKey, giveawayId: g.id, message }];
  });
  return enqueue(db, letters, now);
}

/** One message a day with everything that did not get its own, and what is about to end. */
export async function sendRoundupIfDue(db: Db, now: Date): Promise<number> {
  const { date, hour } = localTime(now);
  if (hour < config.roundupHour || (await readState<string>(db, "roundup")) === date) return 0;

  const { roundup: fresh, unjudged } = await plan(db, now);
  if (unjudged.length) return 0;
  const live = await db.select().from(giveaways).where(claimable(now));
  const tomorrow = after(now, DAY);
  const epic = live.filter((g) => g.store === "epic" && g.firstSeenAt > before(now, DAY)).sort(byWorth);
  const closing = live
    .filter((g) => g.announcedAt && g.announcedAt <= before(now, JUST_SAID) && g.tier !== "small" && g.endsAt && g.endsAt <= tomorrow)
    .sort((a, b) => a.endsAt!.getTime() - b.endsAt!.getTime());
  const upcoming = (await readUpcoming(db, now)).filter((item) => item.startsAt <= after(now, 2 * DAY));

  const liveCount = live.filter((g) => g.store !== "prime").length;
  const message = roundup({ fresh, closing, epic, upcoming, liveCount }, now);
  const queued = message
    ? await enqueue(db, publicOutlets().map((outlet) => ({ outlet, kind: "roundup", dedupeKey: `roundup:${date}`, message })), now)
    : 0;
  if (fresh.length) await markAnnounced(db, fresh, now);
  await writeState(db, "roundup", date, now);
  return queued;
}
