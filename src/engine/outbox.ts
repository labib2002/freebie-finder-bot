import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import {
  type Delivery,
  type DeliveryKind,
  type OutgoingMessage,
  type Subscriber,
  deliveries,
  giveaways,
  subscribers,
} from "../db/schema.ts";
import { announcement } from "../outlets/messages.ts";
import type { Send, SendOutcome } from "../outlets/types.ts";
import { whoHas } from "../people/games.ts";
import { MINUTE, after, before } from "./clock.ts";
import { wants } from "./verdict.ts";

const AT_ONCE = 8;
const MAX_ATTEMPTS = 7;
const RETRY_AFTER = [1, 5, 15, 60, 180, 360].map((minutes) => minutes * MINUTE);
/** Longer waits than this are left for the next pass. */
const WORTH_WAITING = 15_000;
/** A claim this old means the process died while sending. */
const CLAIM_EXPIRES = 10 * MINUTE;

export interface Letter {
  outlet: string;
  kind: DeliveryKind;
  dedupeKey: string;
  giveawayId?: number;
  message: OutgoingMessage;
}

/** Writing the same letter twice is harmless: outlet and dedupe key are unique. */
export async function enqueue(db: Db, letters: Letter[], now: Date): Promise<number> {
  let added = 0;
  for (let i = 0; i < letters.length; i += 200) {
    const rows = await db
      .insert(deliveries)
      .values(letters.slice(i, i + 200).map((letter) => ({ ...letter, nextTryAt: now, createdAt: now })))
      .onConflictDoNothing()
      .returning({ id: deliveries.id });
    added += rows.length;
  }
  return added;
}

export interface FlushOptions {
  send: Send;
  now: () => Date;
  mayPost: boolean;
  ownerChatId: string | null;
  /** No new sends are started after this moment. */
  stopAt: Date;
  sleep: (ms: number) => Promise<unknown>;
}

export interface Flushed {
  sent: number;
  failed: number;
  dry: number;
  /** Channel messages that will never arrive, for the owner. */
  refusedByChannel: string[];
}

export async function flush(db: Db, options: FlushOptions): Promise<Flushed> {
  const { send, now, mayPost, ownerChatId, stopAt, sleep } = options;
  const result: Flushed = { sent: 0, failed: 0, dry: 0, refusedByChannel: [] };

  const deliver = async (next: Delivery) => {
    const [claimed] = await db
      .update(deliveries)
      .set({ status: "sending", claimedAt: now(), attempts: next.attempts + 1 })
      .where(and(eq(deliveries.id, next.id), eq(deliveries.status, next.status), eq(deliveries.attempts, next.attempts)))
      .returning();
    if (!claimed) return;

    const prepared = await prepare(db, claimed, now());
    if ("skip" in prepared) {
      await settle(db, claimed, { status: "failed", error: prepared.skip });
      return;
    }
    if (!mayPost) {
      await settle(db, claimed, { status: "dry", message: prepared.message });
      result.dry++;
      return;
    }

    const request = { outlet: claimed.outlet, message: prepared.message, subscriber: prepared.subscriber, ownerChatId };
    let outcome = await send(request);
    const wait = outcome.ok ? undefined : outcome.retryAfterMs;
    if (wait !== undefined && wait <= WORTH_WAITING && after(now(), wait) < stopAt) {
      await sleep(wait);
      outcome = await send(request);
    }
    await conclude(db, { ...claimed, message: prepared.message }, outcome, now(), result);
  };

  while (now() < stopAt) {
    const batch = await due(db, now());
    if (!batch.length) break;
    const outcomes = await Promise.allSettled(batch.map(deliver));
    const crash = outcomes.find((outcome) => outcome.status === "rejected");
    if (crash) throw crash.reason;
  }
  return result;
}

/** The next message for each reader: public ones first, and never two at once to the same place. */
async function due(db: Db, now: Date): Promise<Delivery[]> {
  const rows = await db
    .select()
    .from(deliveries)
    .where(
      or(
        and(eq(deliveries.status, "pending"), lte(deliveries.nextTryAt, now)),
        and(eq(deliveries.status, "sending"), lte(deliveries.claimedAt, before(now, CLAIM_EXPIRES))),
      ),
    )
    .orderBy(sql`${deliveries.outlet} like 'sub:%'`, asc(deliveries.id))
    .limit(AT_ONCE * 8);
  const first = new Map<string, Delivery>();
  for (const row of rows) if (!first.has(row.outlet)) first.set(row.outlet, row);
  return [...first.values()].slice(0, AT_ONCE);
}

/** A message may have waited for hours, so what it says and who wants it is settled at the last moment. */
async function prepare(
  db: Db,
  { kind, outlet, giveawayId, message, createdAt }: Delivery,
  now: Date,
): Promise<{ skip: string } | { message: OutgoingMessage; subscriber: Subscriber | null }> {
  let subscriber: Subscriber | null = null;
  if (outlet.startsWith("sub:")) {
    [subscriber = null] = await db.select().from(subscribers).where(eq(subscribers.id, Number(outlet.slice(4))));
    if (!subscriber || subscriber.goneAt || subscriber.pausedAt) return { skip: "no longer subscribed" };
  }
  if (!giveawayId) return { message, subscriber };

  const [g] = await db.select().from(giveaways).where(eq(giveaways.id, giveawayId));
  if (kind === "ended") return g && !g.endedAt ? { skip: "it is free again" } : { message, subscriber };
  if (!g || g.endedAt || (g.endsAt && g.endsAt <= now)) return { skip: "ended before it could be sent" };
  if (subscriber && !wants(subscriber, g)) return { skip: "no longer wanted" };
  if (subscriber?.personId && (await whoHas(db, [subscriber.personId], [g]))(subscriber.personId, g)) return { skip: "already has it" };
  if (kind === "update") {
    const { editMessageId, editHasPhoto } = message;
    return { message: { ...announcement(g, now), editMessageId, editHasPhoto }, subscriber };
  }
  const waited = now.getTime() - createdAt.getTime();
  return { message: waited > 10 * MINUTE ? announcement(g, now) : message, subscriber };
}

const settle = (db: Db, delivery: Delivery, patch: Partial<typeof deliveries.$inferInsert>) =>
  db.update(deliveries).set({ claimedAt: null, ...patch }).where(eq(deliveries.id, delivery.id));

async function conclude(db: Db, delivery: Delivery, outcome: SendOutcome, now: Date, result: Flushed) {
  if (outcome.ok) {
    // Later corrections have to know whether they edit a caption or a text.
    const message = outcome.withPhoto === false ? { ...delivery.message, photo: null } : delivery.message;
    await settle(db, delivery, { status: "sent", messageId: outcome.messageId, message, sentAt: now, error: null });
    result.sent++;
    return;
  }
  if (outcome.gone && delivery.outlet.startsWith("sub:")) {
    await db.update(subscribers).set({ goneAt: now }).where(eq(subscribers.id, Number(delivery.outlet.slice(4))));
  }
  if (outcome.permanent || outcome.gone || delivery.attempts >= MAX_ATTEMPTS) {
    await settle(db, delivery, { status: "failed", error: outcome.error });
    result.failed++;
    if (delivery.outlet === "channel") result.refusedByChannel.push(outcome.error);
    return;
  }
  const wait = Math.max(outcome.retryAfterMs ?? 0, RETRY_AFTER[Math.min(delivery.attempts, RETRY_AFTER.length) - 1]);
  await settle(db, delivery, { status: "pending", nextTryAt: after(now, wait), error: outcome.error });
}

/** Public messages about these giveaways that arrived, and personal ones where asked for. Of those, only Telegram's can be edited. */
export function editable(db: Db, giveawayIds: number[], alsoPersonal: number[]) {
  const chats = db
    .select({ outlet: sql<string>`'sub:' || ${subscribers.id}` })
    .from(subscribers)
    .where(eq(subscribers.kind, "telegram"));
  return db
    .select()
    .from(deliveries)
    .where(
      and(
        inArray(deliveries.giveawayId, giveawayIds),
        or(
          inArray(deliveries.outlet, ["channel", "discord"]),
          and(inArray(deliveries.giveawayId, alsoPersonal), inArray(deliveries.outlet, chats)),
        ),
        eq(deliveries.kind, "new"),
        eq(deliveries.status, "sent"),
      ),
    );
}
