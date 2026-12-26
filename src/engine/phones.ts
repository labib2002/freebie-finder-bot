import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { readState, writeState } from "../db/queries.ts";
import { type Giveaway, giveaways } from "../db/schema.ts";
import { phoneLinks } from "../format.ts";
import { DAY, HOUR, before } from "./clock.ts";
import { onePerEdition } from "./merge.ts";
import { type PhonePage, pagesOf } from "./sources/epic-phones.ts";
import type { FetchContext } from "./types.ts";

export type AskPhones = (ctx: FetchContext) => Promise<PhonePage[]>;

const ASK_EVERY = HOUR;

/**
 * The second chance for a phone game whose direct link no source knew. The public list has it by the next morning.
 * Returns the games that just got one.
 */
export async function findPhonePages(db: Db, ask: AskPhones, ctx: FetchContext): Promise<Giveaway[]> {
  const live = await db
    .select()
    .from(giveaways)
    .where(and(eq(giveaways.store, "epic"), eq(giveaways.device, "mobile"), isNull(giveaways.endedAt)));
  const waiting = live.filter((g) => phoneLinks(g).length < g.platforms.length);
  if (!waiting.length) return [];
  const last = await readState<string>(db, "phone-pages");
  if (last && new Date(last) > before(ctx.now, ASK_EVERY) && waiting.every((g) => g.firstSeenAt <= new Date(last))) return [];
  await writeState(db, "phone-pages", ctx.now.toISOString(), ctx.now);

  const list = await ask(ctx);
  const found: Giveaway[] = [];
  for (const g of waiting) {
    const since = before(g.startsAt ?? g.firstSeenAt, DAY).toISOString().slice(0, 10);
    const pages = onePerEdition([...(g.pages ?? []), ...pagesOf(list, g.titleKey, since)]);
    if (!pages || pages.length === g.pages?.length) continue;
    const [row] = await db.update(giveaways).set({ pages }).where(eq(giveaways.id, g.id)).returning();
    if (phoneLinks(row).length > phoneLinks(g).length) found.push(row);
  }
  return found;
}
