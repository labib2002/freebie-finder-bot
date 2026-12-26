import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { readState, writeState } from "../db/queries.ts";
import { giveaways } from "../db/schema.ts";
import { DAY, before } from "./clock.ts";
import type { Past } from "./sources/shop-past.ts";
import type { Device, FetchContext, Span, Store } from "./types.ts";

/** What others wrote down before this project existed, and the year each record starts in. */
const RECORDS = [
  { id: "epic", store: "epic", device: "pc", since: 2018 },
  { id: "epic-phones", store: "epic", device: "mobile", since: 2025 },
  { id: "steam", store: "steam", device: "pc", since: 2022 },
  { id: "gog", store: "gog", device: "pc", since: 2022 },
  { id: "prime", store: "prime", device: "pc", since: 2022 },
] as const satisfies { id: string; store: Store; device: Device; since: number }[];

export type RecordId = (typeof RECORDS)[number]["id"];
export type AskPast = (ctx: FetchContext, id: RecordId) => Promise<Past>;

const ownRecord = (g: { store: Store; device: Device }) => RECORDS.find((r) => r.store === g.store && r.device === g.device);
export const recordedSince = (g: { store: Store; device: Device }): number | null => ownRecord(g)?.since ?? null;

const SHOWN = 10;
/** From now on we write down ourselves what is given away. The others only fill in what we missed. */
const KEPT_FOR = 30 * DAY;

async function read(db: Db, ask: AskPast, ctx: FetchContext, id: RecordId): Promise<Past> {
  const stored = await readState<{ at: string; games: Record<string, Span[]> }>(db, `past:${id}`);
  const kept = stored && new Map(Object.entries(stored.games));
  if (kept && new Date(stored.at) > before(ctx.now, KEPT_FOR)) return kept;
  try {
    const past = await ask(ctx, id);
    await writeState(db, `past:${id}`, { at: ctx.now.toISOString(), games: Object.fromEntries(past) }, ctx.now);
    return past;
  } catch (error) {
    if (kept) return kept;
    throw error;
  }
}

/** Whoever claimed a game years ago still has it, so an earlier giveaway is worth mentioning, in any shop. Looked up once per game. */
export async function rememberPast(db: Db, ask: AskPast, ctx: FetchContext): Promise<void> {
  const waiting = await db
    .select()
    .from(giveaways)
    .where(and(isNull(giveaways.endedAt), isNull(giveaways.earlier)));
  if (!waiting.length) return;

  const answers = await Promise.allSettled(RECORDS.map(({ id }) => read(db, ask, ctx, id)));
  const pasts = RECORDS.flatMap((record, i) => {
    const answer = answers[i];
    return answer.status === "fulfilled" ? [{ record, past: answer.value }] : [];
  });
  for (const g of waiting) {
    const own = ownRecord(g);
    if (own && !pasts.some(({ record }) => record === own)) continue;
    const began = (g.startsAt ?? g.firstSeenAt).toISOString().slice(0, 10);
    const earlier = pasts
      .flatMap(({ record: { store, device }, past }) =>
        (past.get(g.titleKey) ?? []).map((span) => ({
          ...span,
          ...(store === g.store ? {} : { store }),
          ...(device === g.device ? {} : { device }),
        })),
      )
      .filter((span) => span.to < began)
      .sort((a, b) => b.from.localeCompare(a.from))
      .slice(0, SHOWN);
    const here = earlier.find((span) => !span.store && !span.device);
    const freeBeforeAt = g.freeBeforeAt ?? (here ? new Date(here.to) : null);
    await db.update(giveaways).set({ earlier, freeBeforeAt }).where(eq(giveaways.id, g.id));
  }
  const failure = answers.find((answer) => answer.status === "rejected");
  if (failure) throw failure.reason;
}
