import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type LoginKind, type Person, claims, logins, people, sessions, signIns, subscribers } from "../db/schema.ts";
import type { Me } from "./api.ts";
import { ownedBy } from "./games.ts";

type LoginInput = { kind: LoginKind; subject: string; label: string | null };

async function personById(db: Db, id: number): Promise<Person | null> {
  const [person] = await db.select().from(people).where(eq(people.id, id));
  return person ?? null;
}

/** Everything of `from` goes to `into`, then `from` is deleted. */
async function merge(db: Db, from: number, into: number): Promise<void> {
  await db.update(logins).set({ personId: into }).where(eq(logins.personId, from));
  await db.update(sessions).set({ personId: into }).where(eq(sessions.personId, from));
  await db.update(subscribers).set({ personId: into }).where(eq(subscribers.personId, from));
  await db.update(signIns).set({ joins: into }).where(and(eq(signIns.joins, from), eq(signIns.status, "waiting")));
  await db.update(signIns).set({ personId: into }).where(eq(signIns.personId, from));
  const moving = await db.select().from(claims).where(eq(claims.personId, from));
  if (moving.length) {
    await db
      .insert(claims)
      .values(moving.map((claim) => ({ ...claim, personId: into })))
      .onConflictDoUpdate({
        target: [claims.personId, claims.game],
        set: {
          giveawayId: sql.raw("case when excluded.claimed_at < claims.claimed_at then excluded.giveaway_id else claims.giveaway_id end"),
          claimedAt: sql.raw("least(excluded.claimed_at, claims.claimed_at)"),
        },
      });
  }
  const [gone] = await db.delete(people).where(eq(people.id, from)).returning();
  if (gone?.name) await db.update(people).set({ name: gone.name }).where(and(eq(people.id, into), sql`${people.name} is null`));
}

export async function personFor(db: Db, login: LoginInput, now: Date, joins?: number | null): Promise<Person> {
  const label = login.label?.trim() || null;
  return db.transaction(async (tx) => {
    const joining = joins == null ? null : await personById(tx, joins);
    for (let attempt = 0; attempt < 3; attempt++) {
      const [known] = await tx
        .select()
        .from(logins)
        .where(and(eq(logins.kind, login.kind), eq(logins.subject, login.subject)))
        .for("update");
      if (known) {
        const owner = joining?.id ?? known.personId;
        if (owner !== known.personId) await merge(tx, known.personId, owner);
        if (label && label !== known.label) {
          await tx.update(logins).set({ label }).where(and(eq(logins.kind, login.kind), eq(logins.subject, login.subject)));
          await tx.update(people).set({ name: label }).where(eq(people.id, owner));
        }
        return (await personById(tx, owner))!;
      }
      const created = joining
        ? null
        : (await tx.insert(people).values({ name: label, createdAt: now, seenAt: now }).returning())[0];
      const owner = joining?.id ?? created!.id;
      const [added] = await tx
        .insert(logins)
        .values({ kind: login.kind, subject: login.subject, personId: owner, label, createdAt: now })
        .onConflictDoNothing()
        .returning();
      if (added) {
        if (joining && label && !joining.name) await tx.update(people).set({ name: label }).where(eq(people.id, owner));
        return (await personById(tx, owner))!;
      }
      // Somebody else stored this login a moment ago. Their person wins.
      if (created) await tx.delete(people).where(eq(people.id, created.id));
    }
    throw new Error("Could not store the login");
  });
}

/** Telegram chats of this person leave their games out of the alerts. */
export async function linkChats(db: Db, personId: number): Promise<void> {
  const chats = await db
    .select({ subject: logins.subject })
    .from(logins)
    .where(and(eq(logins.personId, personId), eq(logins.kind, "telegram")));
  if (!chats.length) return;
  await db
    .update(subscribers)
    .set({ personId })
    .where(and(eq(subscribers.kind, "telegram"), inArray(subscribers.address, chats.map((c) => c.subject))));
}

export async function forget(db: Db, personId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(subscribers).where(and(eq(subscribers.personId, personId), eq(subscribers.kind, "email")));
    await tx.delete(people).where(eq(people.id, personId));
  });
}

export async function meOf(db: Db, person: Person | null): Promise<Me> {
  if (!person) return { person: null, owned: [] };
  const ways = await db
    .select({ kind: logins.kind, label: logins.label })
    .from(logins)
    .where(eq(logins.personId, person.id))
    .orderBy(asc(logins.createdAt));
  return { person: { name: person.name, ways }, owned: await ownedBy(db, person.id) };
}
