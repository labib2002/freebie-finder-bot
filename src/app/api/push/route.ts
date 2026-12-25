import { createHash } from "node:crypto";
import { and, count, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { config } from "../../../config.ts";
import { database } from "../../../db/client.ts";
import { readState, writeState } from "../../../db/queries.ts";
import { subscribers } from "../../../db/schema.ts";
import { HOUR } from "../../../engine/clock.ts";
import { DEFAULT_STORES } from "../../../engine/types.ts";
import { isPushEndpoint, usableKeys } from "../../../outlets/push.ts";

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

type Callers = { hour: string; counts: Record<string, number> };

const configured = () => Boolean(config.push.publicKey && config.push.privateKey);

function ipv6Prefix(ip: string): string {
  const [left, right] = ip.split("::");
  const head = left ? left.split(":") : [];
  const tail = right === undefined ? [] : right ? right.split(":") : [];
  const groups = right === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

function caller(request: Request): string {
  const ip = (request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0] || "").trim().toLowerCase();
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)(?::\d+)?$/.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip || "unknown";
  return ipv6Prefix(ip.replace(/^\[|\](?::\d+)?$/g, "").replace(/%.*$/, ""));
}

export async function POST(request: Request) {
  if (!configured()) return answer(503, { error: "Browser alerts are not set up" });
  const input = await read(request, subscription);
  if (!input || !isPushEndpoint(input.endpoint) || !usableKeys(input.keys)) {
    return answer(400, { error: "Not a valid push subscription" });
  }
  const db = await database();
  const [known] = await db
    .select({ id: subscribers.id })
    .from(subscribers)
    .where(and(eq(subscribers.kind, "push"), eq(subscribers.address, input.endpoint)));
  if (!known) {
    const [recent] = await db
      .select({ n: count() })
      .from(subscribers)
      .where(and(eq(subscribers.kind, "push"), gt(subscribers.createdAt, new Date(Date.now() - HOUR))));
    if (recent.n >= NEW_PER_HOUR) return answer(429, { error: BUSY });
    const now = new Date();
    const hour = now.toISOString().slice(0, 13);
    const who = createHash("sha256").update(`${caller(request)}\n${hour}\n${config.push.privateKey}`).digest("base64url");
    const stored = await readState<Callers>(db, "push-callers");
    const counts = stored?.hour === hour ? stored.counts : {};
    if ((counts[who] ?? 0) >= NEW_PER_CALLER) return answer(429, { error: BUSY });
    await writeState(db, "push-callers", { hour, counts: { ...counts, [who]: (counts[who] ?? 0) + 1 } } satisfies Callers, now);
  }
  const pushKeys = { p256dh: input.keys.p256dh, auth: input.keys.auth };
  await db
    .insert(subscribers)
    .values({ kind: "push", address: input.endpoint, pushKeys, level: input.level, stores: DEFAULT_STORES, createdAt: new Date() })
    .onConflictDoUpdate({
      target: subscribers.address,
      set: { pushKeys, level: input.level, pausedAt: null, goneAt: null },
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
