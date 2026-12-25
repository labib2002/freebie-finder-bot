import { inArray } from "drizzle-orm";
import { z } from "zod";
import { database } from "../../../../db/client.ts";
import { giveaways } from "../../../../db/schema.ts";
import { DAY } from "../../../../engine/clock.ts";
import { addGames, dropGames } from "../../../../people/games.ts";
import { meOf } from "../../../../people/people.ts";
import { fromThisSite, privately, visitor } from "../../../../people/session.ts";
import { isSlug } from "../../../../site/slug.ts";

const EARLIEST = Date.UTC(2018, 0, 1);

const change = z.object({
  add: z
    .array(z.object({ slug: z.string().refine(isSlug), at: z.unknown() }))
    .max(500)
    .optional(),
  drop: z.array(z.string().min(1).max(300)).max(500).optional(),
});

const when = (at: unknown, now: Date) =>
  typeof at === "number" && Number.isFinite(at) && at >= EARLIEST && at <= now.getTime() + DAY ? new Date(at) : now;

export async function POST(request: Request) {
  if (!fromThisSite(request)) return privately({ error: "Not allowed" }, 403);
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return privately({ error: "That list of games could not be read" }, 400);
  const db = await database();
  const now = new Date();
  const person = await visitor(db, request, now);
  if (!person) return privately(await meOf(db, null));
  const { add = [], drop = [] } = parsed.data;
  await dropGames(db, person.id, drop);
  if (add.length) {
    const found = await db.select().from(giveaways).where(inArray(giveaways.slug, [...new Set(add.map((a) => a.slug))]));
    const bySlug = new Map(found.map((g) => [g.slug, g]));
    const list = add.flatMap((a) => {
      const giveaway = bySlug.get(a.slug);
      return giveaway ? [{ giveaway, at: when(a.at, now) }] : [];
    });
    await addGames(db, person.id, list);
  }
  return privately(await meOf(db, person));
}
