import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { readState, writeState } from "../db/queries.ts";
import { type SourceReport, giveaways } from "../db/schema.ts";
import { storeLink } from "./identity.ts";
import type { ShopRecord } from "./sources/itch.ts";
import type { Device, FetchContext, Finding, Platform } from "./types.ts";

export type AskShop = (ctx: FetchContext, url: string) => Promise<ShopRecord>;

const AT_ONCE = 4;
const PAUSE = 500;
const PER_PASS = 40;
/** Known answers that are asked again in each check, oldest first. */
const RECHECKS = 4;

interface Kept {
  at: string;
  free: boolean;
  priceCents: number | null;
  endsAt: string | null;
}

interface Candidate {
  title: string;
  url: string;
  device: Device;
  platforms: Platform[];
}

export interface Confirmed {
  findings: Finding[];
  /** Games the shop no longer gives away, by their identity in the shop. */
  over: ReadonlySet<string>;
  /** Null when nothing was asked. */
  report: SourceReport | null;
}

const itchRef = (url: string) => {
  const link = storeLink(url);
  return link?.store === "itch" ? link.ref : null;
};

/**
 * Others tell us which itch.io games are free, often with only a day and a guessed price.
 * The shop knows the exact end and price, and whether the giveaway is still on.
 */
export async function confirmAtItch(
  db: Db,
  findings: Finding[],
  ctx: FetchContext,
  ask: AskShop,
  { sleep, late }: { sleep: (ms: number) => Promise<unknown>; late: () => boolean },
): Promise<Confirmed> {
  const started = performance.now();
  const games = await candidates(db, findings);
  if (!games.size) return { findings, over: new Set(), report: null };

  const known = (await readState<Record<string, Kept>>(db, "itch")) ?? {};
  const kept = Object.fromEntries(Object.entries(known).filter(([ref]) => games.has(ref)));
  const due = whoToAsk([...games.keys()], kept, ctx.now);
  const failures: unknown[] = [];
  let asked = 0;
  for (let i = 0; i < due.length && !late(); i += AT_ONCE) {
    if (i) await sleep(PAUSE);
    const batch = due.slice(i, i + AT_ONCE);
    asked += batch.length;
    await Promise.all(
      batch.map(async (ref) => {
        try {
          const record = await ask(ctx, games.get(ref)!.url);
          kept[ref] = { ...record, endsAt: record.endsAt?.toISOString() ?? null, at: ctx.now.toISOString() };
        } catch (error) {
          failures.push(error);
        }
      }),
    );
  }
  await writeState(db, "itch", kept, ctx.now);

  const over = new Set([...games.keys()].filter((ref) => kept[ref] && !kept[ref].free));
  const confirmed = [...games].filter(([ref]) => kept[ref]?.free).map(([ref, game]) => finding(ref, game, kept[ref]));
  const report: SourceReport = {
    id: "itch",
    ok: failures.length < asked,
    count: confirmed.length,
    ms: Math.round(performance.now() - started),
  };
  if (!report.ok) report.error = failures[0] instanceof Error ? failures[0].message : String(failures[0]);
  return {
    findings: [...findings.filter((f) => !over.has(itchRef(f.url) ?? "")), ...confirmed],
    over,
    report: asked ? report : null,
  };
}

/** Everything free on itch.io that others list now, and what we already show. */
async function candidates(db: Db, findings: Finding[]): Promise<Map<string, Candidate>> {
  const shown = await db
    .select({ title: giveaways.title, url: giveaways.url, device: giveaways.device, platforms: giveaways.platforms })
    .from(giveaways)
    .where(and(eq(giveaways.store, "itch"), isNull(giveaways.endedAt)));
  const games = new Map<string, Candidate>();
  for (const { title, url, device, platforms } of [...findings, ...shown]) {
    const ref = itchRef(url);
    if (ref && !games.has(ref)) games.set(ref, { title, url, device, platforms });
  }
  return games;
}

/** Those never asked about, those whose deadline has passed since, and the ones asked longest ago. */
function whoToAsk(refs: string[], kept: Record<string, Kept>, now: Date): string[] {
  const urgent = refs.filter((ref) => {
    const answer = kept[ref];
    return !answer || (answer.endsAt !== null && new Date(answer.endsAt) <= now && answer.at < answer.endsAt);
  });
  const rest = refs.filter((ref) => !urgent.includes(ref)).sort((a, b) => kept[a].at.localeCompare(kept[b].at));
  return [...urgent, ...rest.slice(0, RECHECKS)].slice(0, PER_PASS);
}

const finding = (ref: string, game: Candidate, answer: Kept): Finding => ({
  ...game,
  source: "itch",
  ref,
  store: "itch",
  official: true,
  startsAt: null,
  endsAt: answer.endsAt ? new Date(answer.endsAt) : null,
  endsExact: answer.endsAt !== null,
  priceCents: answer.priceCents,
  imageUrl: null,
  blurb: null,
  steamAppId: null,
  rating: null,
  via: null,
});
