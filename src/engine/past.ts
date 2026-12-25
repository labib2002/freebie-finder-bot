import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { giveaways } from "../db/schema.ts";
import type { Past } from "./sources/epic-past.ts";
import type { FetchContext } from "./types.ts";

export type AskPast = (ctx: FetchContext) => Promise<Past>;

const SHOWN = 10;

/** Whoever claimed a game years ago still has it, so an earlier giveaway is worth mentioning. Asked once per game. */
export async function rememberPast(db: Db, ask: AskPast, ctx: FetchContext): Promise<void> {
  const waiting = await db
    .select()
    .from(giveaways)
    .where(and(eq(giveaways.store, "epic"), eq(giveaways.device, "pc"), isNull(giveaways.endedAt), isNull(giveaways.earlier)));
  if (!waiting.length) return;
  const past = await ask(ctx);
  for (const g of waiting) {
    const began = (g.startsAt ?? g.firstSeenAt).toISOString().slice(0, 10);
    const earlier = (past.get(g.titleKey) ?? []).filter((span) => span.to < began).slice(0, SHOWN);
    const freeBeforeAt = g.freeBeforeAt ?? (earlier.length ? new Date(earlier[0].to) : null);
    await db.update(giveaways).set({ earlier, freeBeforeAt }).where(eq(giveaways.id, g.id));
  }
}
