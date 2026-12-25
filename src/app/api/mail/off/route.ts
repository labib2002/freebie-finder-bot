import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { database } from "../../../../db/client.ts";
import { subscribers } from "../../../../db/schema.ts";
import { checkOff } from "../../../../outlets/email.ts";

export const dynamic = "force-dynamic";

const input = z.object({ s: z.union([z.string(), z.number()]).transform(String), k: z.string().max(200) });

const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

async function fromBody(request: Request): Promise<unknown> {
  if (!(request.headers.get("content-type") ?? "").includes("json")) return null;
  return request.json().catch(() => null);
}

/** Mail programs post here with one click, so the key may come in the address or in a JSON body. */
export async function POST(request: Request) {
  const query = new URL(request.url).searchParams;
  const given = query.has("s") ? { s: query.get("s"), k: query.get("k") } : await fromBody(request);
  const parsed = input.safeParse(given);
  if (!parsed.success || !checkOff(parsed.data.s, parsed.data.k)) {
    return answer(400, { error: "This link to stop the emails is not right." });
  }
  const db = await database();
  await db.delete(subscribers).where(and(eq(subscribers.id, Number(parsed.data.s)), eq(subscribers.kind, "email")));
  return answer(200, { ok: true });
}
