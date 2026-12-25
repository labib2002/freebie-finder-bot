import { and, count, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { config } from "../../../config.ts";
import { database } from "../../../db/client.ts";
import { subscribers } from "../../../db/schema.ts";
import { HOUR } from "../../../engine/clock.ts";
import { DEFAULT_STORES } from "../../../engine/types.ts";
import { isPushEndpoint, usableKeys } from "../../../outlets/push.ts";
import { visitor } from "../../../people/session.ts";
import { allow } from "../../limits.ts";

const subscription = z.object({
  endpoint: z.string().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  level: z.enum(["big", "good", "all"]).default("big"),
});

const removal = z.object({ endpoint: z.string().max(2000) });

const answer = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

async function read<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  const body: unknown = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

/** Anyone can call this address, so a flood of made-up browsers has to stop somewhere. */
const NEW_PER_HOUR = 1000;
const NEW_PER_CALLER = 10;
const BUSY = "Too many new browsers right now. Try again in an hour.";

const configured = () => Boolean(config.push.publicKey && config.push.privateKey);

export async function POST(request: Request) {
  if (!configured()) return answer(503, { error: "Browser alerts are not set up" });
  const input = await read(request, subscription);
  if (!input || !isPushEndpoint(input.endpoint) || !usableKeys(input.keys)) {
    return answer(400, { error: "Not a valid push subscription" });
  }
  const db = await database();
  const now = new Date();
  const person = await visitor(db, request, now);
  const [known] = await db
    .select({ id: subscribers.id })
    .from(subscribers)
    .where(and(eq(subscribers.kind, "push"), eq(subscribers.address, input.endpoint)));
  if (!known) {
    const [recent] = await db
      .select({ n: count() })
      .from(subscribers)
      .where(and(eq(subscribers.kind, "push"), gt(subscribers.createdAt, new Date(now.getTime() - HOUR))));
    if (recent.n >= NEW_PER_HOUR) return answer(429, { error: BUSY });
    if (!(await allow(db, "push", request, NEW_PER_CALLER, now))) return answer(429, { error: BUSY });
  }
  const pushKeys = { p256dh: input.keys.p256dh, auth: input.keys.auth };
  await db
    .insert(subscribers)
    .values({ kind: "push", address: input.endpoint, pushKeys, level: input.level, stores: DEFAULT_STORES, personId: person?.id ?? null, createdAt: now })
    .onConflictDoUpdate({
      target: subscribers.address,
      set: { pushKeys, level: input.level, pausedAt: null, goneAt: null, ...(person ? { personId: person.id } : {}) },
    });
  return answer(200, { ok: true, level: input.level });
}

export async function DELETE(request: Request) {
  if (!configured()) return answer(503, { error: "Browser alerts are not set up" });
  const input = await read(request, removal);
  if (!input || !isPushEndpoint(input.endpoint)) return answer(400, { error: "Not a valid push subscription" });
  const db = await database();
  await db.delete(subscribers).where(and(eq(subscribers.kind, "push"), eq(subscribers.address, input.endpoint)));
  return answer(200, { ok: true });
}
