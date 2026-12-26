import { eq, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { readState, writeState } from "../db/queries.ts";
import { type PassReport, type SourceReport, deliveries, passes, sessions, signIns, state } from "../db/schema.ts";
import type { BotIdentity, Send } from "../outlets/types.ts";
import { alertSubscribers, announceWorthy, correctMessages, sendRoundupIfDue } from "./announce.ts";
import { DAY, HOUR, MINUTE, after, before } from "./clock.ts";
import { type AskShop, confirmAtItch } from "./confirm.ts";
import { recordHealth, reportFailures, reportRefusals, reportUnusable } from "./health.ts";
import { storeLink } from "./identity.ts";
import { closeFinished, record } from "./ledger.ts";
import { mergeFindings } from "./merge.ts";
import { type AskCountries, type AskOrder, findCountries, findOrders } from "./orders.ts";
import { flush } from "./outbox.ts";
import { type AskPast, rememberPast } from "./past.ts";
import { type AskPhones, findPhonePages } from "./phones.ts";
import { type Lookup, rateNew } from "./rate.ts";
import type { FetchContext, Finding, Source, SourceId, Upcoming } from "./types.ts";

const LEASE = 4 * MINUTE;
/** GamerPower allows ten requests a second. This stays at half of that. */
const LINKS_AT_ONCE = 5;
const LINKS_PAUSE = 1000;
const LINKS_PER_PASS = 60;
const LINKS_KEPT = 400;
const LINK_RETRY = 6 * HOUR;
/** The host stops a check after 200 seconds. Looking things up ends early enough to leave time for sending. */
const LOOKUPS_UNTIL = 80_000;
const SENDING_UNTIL = 130_000;

export interface PassDeps {
  db: Db;
  sources: Source[];
  fetch: typeof fetch;
  now: () => Date;
  send: Send;
  mayPost: boolean;
  lookup: Lookup;
  resolveLink: (ctx: FetchContext, url: string) => Promise<string | null>;
  askItch: AskShop;
  askPast: AskPast;
  askPhones: AskPhones;
  /** Only with a key for egdata, like the next one. */
  askOrder?: AskOrder;
  askCountries?: AskCountries;
  /** Registers the bot with Telegram when needed. */
  setup?: () => Promise<BotIdentity | null>;
  sleep?: (ms: number) => Promise<unknown>;
}

export type PassResult = { ran: false } | { ran: true; ok: boolean; report: PassReport };

/** One complete check. Safe to call from anywhere at any time: only one runs, and a repeat sends nothing twice. */
export async function runPass(trigger: string, deps: PassDeps): Promise<PassResult> {
  const { db, now, sleep = wait } = deps;
  const startedAt = now();
  const late = () => now().getTime() - startedAt.getTime() > LOOKUPS_UNTIL;
  if (!(await takeLease(db, startedAt))) return { ran: false };

  const [pass] = await db.insert(passes).values({ trigger, startedAt }).returning({ id: passes.id });
  const report: PassReport = { checked: false, sources: [], opened: [], ended: [], queued: 0, sent: 0, failed: 0, notes: [] };
  let ok = true;
  const step = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      ok = false;
      report.notes.push(`${name}: ${message(error)}`);
      console.error(`Pass ${pass.id}, ${name}`, error);
    }
  };

  let owner: string | null = null;
  await step("bot setup", async () => {
    owner = (await readState<BotIdentity>(db, "bot"))?.ownerChatId ?? null;
    owner = (await deps.setup?.())?.ownerChatId ?? owner;
  });

  await step("checking stores", async () => {
    const ctx: FetchContext = { fetch: deps.fetch, now: startedAt };
    const { findings, upcoming, reports } = await collect(deps.sources, ctx);
    report.sources = reports;
    const located = await addStoreLinks(db, findings, ctx, { resolveLink: deps.resolveLink, sleep, late });
    const itch = await confirmAtItch(db, located, ctx, deps.askItch, { sleep, late });
    if (itch.report) reports.push(itch.report);
    const answering = new Set(reports.filter((r) => r.ok).map((r) => r.id));
    report.queued += await recordHealth(db, reports, startedAt);
    await saveUpcoming(db, upcoming, answering, startedAt);

    const { opened, raised, moved, linked, problems } = await record(db, mergeFindings(itch.findings), startedAt);
    const closed = await closeFinished(db, answering, startedAt, itch.over);
    report.checked = true;
    const rated = await rateNew(db, deps.lookup, startedAt, late);
    if (rated.error) report.notes.push(`ratings: ${rated.error}`);
    if (!late()) await rememberPast(db, deps.askPast, ctx).catch((error) => report.notes.push(`past giveaways: ${message(error)}`));
    try {
      if (!late()) linked.push(...(await findPhonePages(db, deps.askPhones, ctx)));
    } catch (error) {
      report.notes.push(`phone games: ${message(error)}`);
    }
    try {
      if (deps.askOrder && !late()) linked.push(...(await findOrders(db, deps.askOrder, ctx)));
    } catch (error) {
      report.notes.push(`order numbers: ${message(error)}`);
    }
    if (deps.askCountries && !late()) {
      await findCountries(db, deps.askCountries, ctx).catch((error) => report.notes.push(`countries: ${message(error)}`));
    }

    report.opened = opened.map((g) => g.title);
    report.ended = closed.map((g) => g.title);
    report.queued += await correctMessages(db, { moved, linked, closed }, startedAt);
    report.queued += await alertSubscribers(db, [...opened, ...raised, ...rated.raised], startedAt);
    if (problems.length) report.notes.push(`could not store ${problems.length} listings, first: ${problems[0]}`);
    report.queued += await reportUnusable(db, problems, startedAt);
  });

  await step("announcing", async () => {
    report.queued += await announceWorthy(db, startedAt);
    report.queued += await sendRoundupIfDue(db, startedAt);
  });

  await step("sending", async () => {
    report.queued += await reportFailures(db, pass.id, startedAt);
    const stopAt = after(startedAt, SENDING_UNTIL);
    const options = { send: deps.send, now, mayPost: deps.mayPost, ownerChatId: owner, sleep, stopAt };
    const first = await flush(db, options);
    if (await reportRefusals(db, first.refusedByChannel, now())) await flush(db, options);
    report.sent = first.sent;
    report.failed = first.failed;
    if (first.dry) report.notes.push(`${first.dry} messages written but not sent: this is not the live bot`);
  });

  await step("tidying up", async () => {
    await db.delete(passes).where(lt(passes.startedAt, before(startedAt, 14 * DAY)));
    await db.delete(deliveries).where(lt(deliveries.createdAt, before(startedAt, 120 * DAY)));
    await db.delete(sessions).where(lt(sessions.expiresAt, startedAt));
    await db.delete(signIns).where(lt(signIns.createdAt, before(startedAt, DAY)));
  });

  await db.update(passes).set({ finishedAt: now(), ok, report, error: ok ? null : report.notes.join("; ") }).where(eq(passes.id, pass.id));
  await releaseLease(db, now());
  return { ran: true, ok, report };
}

const wait = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms));

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function takeLease(db: Db, now: Date): Promise<boolean> {
  const value = { until: after(now, LEASE).toISOString() };
  const rows = await db
    .insert(state)
    .values({ key: "lease", value, updatedAt: now })
    .onConflictDoUpdate({
      target: state.key,
      set: { value, updatedAt: now },
      setWhere: sql`(${state.value}->>'until')::timestamptz <= ${now.toISOString()}::timestamptz`,
    })
    .returning({ key: state.key });
  return rows.length === 1;
}

const releaseLease = (db: Db, now: Date) => writeState(db, "lease", { until: now.toISOString() }, now);

async function collect(sources: Source[], ctx: FetchContext) {
  const outcomes = await Promise.all(
    sources.map(async (source) => {
      const started = performance.now();
      const ms = () => Math.round(performance.now() - started);
      try {
        const found = await source.collect(ctx);
        const count = found.findings.length + found.upcoming.length;
        return { found, report: { id: source.id, ok: true, count, ms: ms() } satisfies SourceReport };
      } catch (error) {
        const report: SourceReport = { id: source.id, ok: false, count: 0, ms: ms(), error: message(error).slice(0, 200) };
        return { found: { findings: [], upcoming: [] }, report };
      }
    }),
  );
  return {
    findings: outcomes.flatMap((outcome) => outcome.found.findings),
    upcoming: outcomes.flatMap((outcome) => outcome.found.upcoming),
    reports: outcomes.map((outcome) => outcome.report),
  };
}

/** A source that is down keeps what it promised last time. */
async function saveUpcoming(db: Db, fresh: Upcoming[], answering: ReadonlySet<SourceId>, now: Date) {
  const kept = ((await readState<Upcoming[]>(db, "upcoming")) ?? []).filter((item) => !answering.has(item.source));
  await writeState(db, "upcoming", [...kept, ...fresh], now);
}

/**
 * Aggregators hide the shop behind their own address. The real one identifies the game exactly
 * and saves the reader a click. Each is looked up once and remembered.
 */
async function addStoreLinks(
  db: Db,
  findings: Finding[],
  ctx: FetchContext,
  { resolveLink, sleep, late }: Pick<PassDeps, "resolveLink"> & { sleep: (ms: number) => Promise<unknown>; late: () => boolean },
): Promise<Finding[]> {
  const known = (await readState<Record<string, string>>(db, "links")) ?? {};
  const failed = (await readState<Record<string, string>>(db, "links-failed")) ?? {};
  const hidden = findings.filter((finding) => !finding.official && !storeLink(finding.url));
  const retryBefore = before(ctx.now, LINK_RETRY).toISOString();
  const missing = hidden
    .filter(({ url }) => !known[url] && (!failed[url] || failed[url] <= retryBefore))
    .sort((a, b) => (failed[a.url] ?? "").localeCompare(failed[b.url] ?? ""))
    .slice(0, LINKS_PER_PASS);
  const learned: [string, string][] = [];
  const lost: [string, string][] = [];
  for (let i = 0; i < missing.length && !late(); i += LINKS_AT_ONCE) {
    if (i) await sleep(LINKS_PAUSE);
    await Promise.all(
      missing.slice(i, i + LINKS_AT_ONCE).map(async ({ url }) => {
        const target = await resolveLink(ctx, url);
        if (target) learned.push([url, target]);
        else lost.push([url, ctx.now.toISOString()]);
      }),
    );
  }
  const links = Object.fromEntries([...Object.entries(known), ...learned].slice(-LINKS_KEPT));
  if (learned.length) await writeState(db, "links", links, ctx.now);
  if (lost.length) await writeState(db, "links-failed", Object.fromEntries([...Object.entries(failed), ...lost].slice(-LINKS_KEPT)), ctx.now);
  return findings.map((finding) => {
    const target = links[finding.url];
    if (!target || finding.official) return finding;
    const store = storeLink(target)?.store;
    return store ? { ...finding, url: target, store, via: null } : { ...finding, url: target };
  });
}
