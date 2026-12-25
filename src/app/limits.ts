import { createHash } from "node:crypto";
import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { readState, writeState } from "../db/queries.ts";

type Callers = { hour: string; counts: Record<string, number> };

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

/** Counts per caller and per hour. Callers' addresses are never stored, only a keyed hash that changes every hour. */
export async function allow(db: Db, what: string, request: Request, perHour: number, now: Date): Promise<boolean> {
  const hour = now.toISOString().slice(0, 13);
  const key = config.secret ?? config.push.privateKey ?? "";
  const who = createHash("sha256").update(`${caller(request)}\n${hour}\n${key}`).digest("base64url");
  const name = `${what}-callers`;
  const stored = await readState<Callers>(db, name);
  const counts = stored?.hour === hour ? stored.counts : {};
  if ((counts[who] ?? 0) >= perHour) return false;
  await writeState(db, name, { hour, counts: { ...counts, [who]: (counts[who] ?? 0) + 1 } } satisfies Callers, now);
  return true;
}
