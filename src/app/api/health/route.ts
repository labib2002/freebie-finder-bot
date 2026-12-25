import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { database } from "../../../db/client.ts";
import { lastPassAt, lastStartAt } from "../../../db/queries.ts";
import { sourceHealth } from "../../../db/schema.ts";
import { MINUTE } from "../../../engine/clock.ts";
import { livePass } from "../../../engine/live.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 200;

const OVERDUE = 80 * MINUTE;
const DEAD = 150 * MINUTE;

/** Says whether checks are happening. When the scheduler has gone quiet, asking is enough to start one. */
export async function GET() {
  const db = await database();
  const last = await lastPassAt(db);
  const since = (at: Date | null) => (at ? Date.now() - at.getTime() : Infinity);
  if (since(await lastStartAt(db)) > OVERDUE) {
    after(async () => {
      const result = await livePass("backup");
      if (result.ran) revalidatePath("/", "layout");
    });
  }
  const sources = await db.select({ id: sourceHealth.source, ok: sourceHealth.ok }).from(sourceHealth);
  const alive = since(last) <= DEAD;
  return Response.json(
    { ok: alive, lastCheckedAt: last, sources },
    { status: alive ? 200 : 503, headers: { "Cache-Control": alive ? "public, s-maxage=60" : "no-store" } },
  );
}
