import { desc, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type SourceHealth, type SourceReport, passes, sourceHealth } from "../db/schema.ts";
import { SOURCE_LABEL, duration } from "../format.ts";
import { ownerNotice } from "../outlets/messages.ts";
import { DAY, HOUR, localTime } from "./clock.ts";
import { type Letter, enqueue } from "./outbox.ts";
import type { SourceId } from "./types.ts";

const TELL_OWNER_AFTER = 6 * HOUR;
const FAILED_IN_A_ROW = 3;
/** These always have something to give away. Nothing for this long means the reader is broken, not the shop. */
const NEVER_QUIET: Partial<Record<SourceId, number>> = {
  epic: 9 * DAY,
  egdata: 9 * DAY,
  lootscraper: 9 * DAY,
  gamerpower: 2 * DAY,
};

type Trouble = { since: Date; text: string } | null;

export function troubleWith(health: SourceHealth, now: Date): Trouble {
  const name = SOURCE_LABEL[health.source];
  if (health.failingSince && now.getTime() - health.failingSince.getTime() >= TELL_OWNER_AFTER) {
    return {
      since: health.failingSince,
      text: `${name} has not answered for ${duration(now.getTime() - health.failingSince.getTime())}: ${health.lastError ?? "unknown error"}.`,
    };
  }
  const limit = NEVER_QUIET[health.source];
  if (limit && health.ok && health.lastFoundAt && now.getTime() - health.lastFoundAt.getTime() >= limit) {
    return {
      since: health.lastFoundAt,
      text: `${name} answers, but has listed nothing for ${duration(now.getTime() - health.lastFoundAt.getTime())}. Its page may have changed.`,
    };
  }
  return null;
}

/** Remembers how each source is doing and tells the owner once per outage, and once when it is over. */
export async function recordHealth(db: Db, reports: SourceReport[], now: Date): Promise<number> {
  const known = new Map((await db.select().from(sourceHealth)).map((row) => [row.source, row]));
  const letters: Letter[] = [];
  for (const report of reports) {
    const old = known.get(report.id);
    const row = {
      source: report.id,
      ok: report.ok,
      count: report.count,
      lastOkAt: report.ok ? now : (old?.lastOkAt ?? null),
      // A source seen for the first time starts its quiet period now.
      lastFoundAt: report.count > 0 || !old ? now : old.lastFoundAt,
      failingSince: report.ok ? null : (old?.failingSince ?? now),
      lastError: report.ok ? null : (report.error ?? "unknown error"),
      alertedAt: old?.alertedAt ?? null,
    };
    const trouble = troubleWith(row, now);
    if (trouble && !row.alertedAt) {
      row.alertedAt = now;
      letters.push(letter(`trouble:${report.id}:${trouble.since.toISOString()}`, "Freebie Finder needs a look", trouble.text));
    } else if (!trouble && row.alertedAt && report.ok) {
      letters.push(letter(`fixed:${report.id}:${row.alertedAt.toISOString()}`, "Fixed", `${SOURCE_LABEL[report.id]} is working again.`));
      row.alertedAt = null;
    }
    const { source, ...values } = row;
    if (old) await db.update(sourceHealth).set(values).where(eq(sourceHealth.source, source));
    else await db.insert(sourceHealth).values(row);
  }
  return enqueue(db, letters, now);
}

const letter = (dedupeKey: string, title: string, ...lines: string[]): Letter => ({
  outlet: "owner",
  kind: "notice",
  dedupeKey,
  message: ownerNotice(title, lines),
});

/** Tells the owner at most once a day about each kind of problem. */
const daily = (db: Db, kind: string, now: Date, title: string, ...lines: string[]) =>
  enqueue(db, [letter(`${kind}:${localTime(now).date}`, title, ...lines)], now);

/** The channel turned a message down, for example because the bot lost its admin rights. */
export const reportRefusals = async (db: Db, errors: string[], now: Date) =>
  errors.length ? daily(db, "refused", now, "The channel refused a message", `Telegram said: ${errors[0]}.`) : 0;

export const reportUnusable = async (db: Db, problems: string[], now: Date) =>
  problems.length ? daily(db, "unusable", now, "Some listings could not be stored", ...problems.slice(0, 5)) : 0;

/** One failed check is a hiccup. Several in a row need a person. */
export async function reportFailures(db: Db, currentPass: number, now: Date): Promise<number> {
  const recent = await db
    .select({ ok: passes.ok, error: passes.error })
    .from(passes)
    .where(ne(passes.id, currentPass))
    .orderBy(desc(passes.startedAt))
    .limit(FAILED_IN_A_ROW);
  if (recent.length < FAILED_IN_A_ROW || recent.some((pass) => pass.ok)) return 0;
  const reason = recent[0].error ?? "it stopped before it could finish";
  return daily(db, "failing", now, `The last ${FAILED_IN_A_ROW} checks failed`, `The newest one said: ${reason}.`);
}
