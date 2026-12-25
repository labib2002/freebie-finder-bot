import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type AlertLevel, type LoginKind, type Person, type SignIn, signIns } from "../db/schema.ts";
import { MINUTE } from "../engine/clock.ts";
import { linkChats, personFor } from "./people.ts";

export interface Started {
  token: string;
  browser: string;
  number: number;
  expiresAt: Date;
}

/** 24 random bytes: 32 characters, which Telegram accepts in a start parameter. */
export const newToken = () => randomBytes(24).toString("base64url");
export const hashOf = (token: string) => createHash("sha256").update(token).digest("base64url");

/** How long an approved request can still be collected after it would have expired. */
const COLLECT_GRACE = 2 * MINUTE;

export async function startSignIn(
  db: Db,
  input: { kind: "telegram" | "email"; joins: number | null; address?: string; alerts?: AlertLevel | null; lasts?: number },
  now: Date,
): Promise<Started> {
  const token = newToken();
  const browser = newToken();
  const number = randomInt(10, 100);
  const expiresAt = new Date(now.getTime() + (input.lasts ?? 10 * MINUTE));
  await db.insert(signIns).values({
    kind: input.kind,
    token: hashOf(token),
    browser: hashOf(browser),
    number,
    address: input.address ?? null,
    alerts: input.alerts ?? null,
    joins: input.joins,
    createdAt: now,
    expiresAt,
  });
  return { token, browser, number, expiresAt };
}

const open = (now: Date) => and(eq(signIns.status, "waiting"), gt(signIns.expiresAt, now));

/** The request behind the token in a link, when it still waits and is not too old. */
export async function openSignIn(db: Db, token: string, now: Date): Promise<SignIn | null> {
  const [row] = await db.select().from(signIns).where(and(eq(signIns.token, hashOf(token)), open(now)));
  return row ?? null;
}

export async function signInById(db: Db, id: number, now: Date): Promise<SignIn | null> {
  const [row] = await db.select().from(signIns).where(and(eq(signIns.id, id), open(now)));
  return row ?? null;
}

/** Throws when the request no longer waits, and then changes nothing. */
export async function approveSignIn(
  db: Db,
  signIn: SignIn,
  login: { kind: LoginKind; subject: string; label: string | null },
  now: Date,
): Promise<Person> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(signIns).where(and(eq(signIns.id, signIn.id), open(now))).for("update");
    if (!row) throw new Error("This sign-in is no longer open");
    const person = await personFor(tx, login, now, row.joins);
    await tx.update(signIns).set({ status: "approved", personId: person.id }).where(eq(signIns.id, row.id));
    await linkChats(tx, person.id);
    return person;
  });
}

export async function refuseSignIn(db: Db, id: number): Promise<void> {
  await db.update(signIns).set({ status: "refused" }).where(and(eq(signIns.id, id), eq(signIns.status, "waiting")));
}

/** What became of the request this browser started. "done" can be collected once. */
export async function collectSignIn(
  db: Db,
  browser: string,
  now: Date,
): Promise<{ state: "waiting" | "refused" | "expired" } | { state: "done"; personId: number }> {
  const [row] = await db
    .select()
    .from(signIns)
    .where(eq(signIns.browser, hashOf(browser)))
    .orderBy(desc(signIns.id))
    .limit(1);
  if (!row) return { state: "expired" };
  if (row.status === "refused") return { state: "refused" };
  if (row.status === "waiting") return row.expiresAt > now ? { state: "waiting" } : { state: "expired" };
  if (row.status !== "approved" || !row.personId || now.getTime() > row.expiresAt.getTime() + COLLECT_GRACE) {
    return { state: "expired" };
  }
  const [used] = await db
    .update(signIns)
    .set({ status: "used" })
    .where(and(eq(signIns.id, row.id), eq(signIns.status, "approved")))
    .returning();
  return used?.personId ? { state: "done", personId: used.personId } : { state: "expired" };
}
