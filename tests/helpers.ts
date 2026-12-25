import { sql } from "drizzle-orm";
import { config } from "../src/config.ts";
import { type Db, embedded, migrate } from "../src/db/client.ts";
import type { PassReport } from "../src/db/schema.ts";
import type { Finding, Source, SourceId, Upcoming } from "../src/engine/types.ts";
import type { SendOutcome, SendRequest } from "../src/outlets/types.ts";

export async function testDb() {
  const connection = await embedded();
  await migrate(connection);
  const name = config.databaseSchema;
  const tables = ["deliveries", "giveaway_keys", "giveaways", "subscribers", "passes", "source_health", "state"].concat(
    ["people", "logins", "sessions", "claims", "sign_ins"],
  );
  return {
    db: connection.db,
    reset: async () => {
      await connection.db.execute(sql.raw(`truncate ${tables.map((t) => `${name}.${t}`).join(", ")} restart identity cascade`));
    },
    close: connection.close,
  };
}

export type { Db };

export const at = (text: string) => new Date(text);

export const quietReport: PassReport = { checked: true, sources: [], opened: [], ended: [], queued: 0, sent: 0, failed: 0, notes: [] };

let serial = 0;
export function finding(overrides: Partial<Finding> & { title: string }): Finding {
  const source = overrides.source ?? "gamerpower";
  return {
    source,
    ref: overrides.ref ?? `ref-${++serial}`,
    store: "epic",
    device: "pc",
    platforms: ["windows"],
    url: `https://www.gamerpower.com/open/${overrides.title.toLowerCase().replace(/\W+/g, "-")}`,
    official: source !== "gamerpower",
    startsAt: null,
    endsAt: null,
    endsExact: false,
    priceCents: null,
    imageUrl: null,
    blurb: null,
    steamAppId: null,
    rating: null,
    via: null,
    ...overrides,
  };
}

/** A shop whose shelves the test can change between passes. */
export function shop(id: SourceId) {
  const shelf = { findings: [] as Finding[], upcoming: [] as Upcoming[], down: null as string | null };
  const source: Source = {
    id,
    label: id,
    official: id !== "gamerpower",
    collect: async () => {
      if (shelf.down) throw new Error(shelf.down);
      return { findings: [...shelf.findings], upcoming: [...shelf.upcoming] };
    },
  };
  return Object.assign(shelf, { source });
}

/** Stands in for Telegram: remembers what arrived and can be told to misbehave. */
export function mailbox() {
  const arrived: SendRequest[] = [];
  const answers: { outlet: string; outcome: SendOutcome | "crash" }[] = [];
  let id = 100;
  return {
    arrived,
    /** The answer to the next message for this outlet. After that everything succeeds. */
    next: (outlet: string, outcome: SendOutcome | "crash") => void answers.push({ outlet, outcome }),
    to: (outlet: string) => arrived.filter((request) => request.outlet === outlet),
    clear: () => void (arrived.length = 0),
    send: async (request: SendRequest): Promise<SendOutcome> => {
      const planned = answers.findIndex((a) => a.outlet === request.outlet);
      const answer = planned < 0 ? undefined : answers.splice(planned, 1)[0].outcome;
      if (answer === "crash") throw new Error("process died");
      if (answer && !answer.ok) return answer;
      arrived.push(request);
      return answer ?? { ok: true, messageId: request.message.editMessageId ?? String(++id) };
    },
  };
}
