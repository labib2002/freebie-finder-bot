import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { writeState } from "../src/db/queries.ts";
import { deliveries, giveaways, subscribers } from "../src/db/schema.ts";
import { MINUTE } from "../src/engine/clock.ts";
import { runPass } from "../src/engine/pass.ts";
import { addGames } from "../src/people/games.ts";
import { personFor } from "../src/people/people.ts";
import { at, finding } from "./helpers.ts";
import { deathloopAtEpic, rulebound, useStore, world as newWorld } from "./world.ts";

const store = useStore();
const world = (start: string) => newWorld(store.db, start);

describe("when sending misbehaves", () => {
  const start = async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    return w;
  };

  it("waits as long as Telegram asks", async () => {
    const w = await start();
    w.mail.next("channel", { ok: false, error: "Too Many Requests", retryAfterMs: 5000 });
    await w.pass();
    expect(w.mail.to("channel")).toHaveLength(1);
  });

  it("tries again later when Telegram is down, and says how long is left at that moment", async () => {
    const w = await start();
    w.mail.next("channel", { ok: false, error: "Bad Gateway" });
    await w.pass();
    expect(w.mail.arrived).toHaveLength(0);
    await w.pass("2026-12-25T20:10:00Z");
    expect(w.mail.to("channel")[0].message.html).toContain("in 19 hours");
  });

  it("leaves sending to the next check when this one has taken too long", async () => {
    const w = await start();
    const { lookup } = w.deps;
    w.deps.lookup = async (...asked) => {
      w.wait(140_000);
      return lookup(...asked);
    };
    await w.pass();
    expect(w.mail.arrived).toHaveLength(0);
    await w.pass("2026-12-25T16:20:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);
  });

  it("corrects the text when the picture had been refused", async () => {
    const w = await start();
    w.mail.next("channel", { ok: true, messageId: "500", withPhoto: false });
    await w.pass();
    w.epic.findings = [];
    await w.pass("2026-12-26T16:05:00Z");
    expect(w.mail.to("channel")).toHaveLength(2);
    expect(w.mail.to("channel")[1].message).toMatchObject({ editMessageId: "500", editHasPhoto: false });
  });

  it("never brings an ended message back to life with a late correction", async () => {
    const w = await start();
    await w.pass();
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-26"), endsAt: at("2026-12-26T14:00:00Z") }];
    w.mail.next("channel", { ok: false, error: "Bad Gateway" });
    await w.pass("2026-12-25T17:00:00Z");
    await store.db.update(deliveries).set({ nextTryAt: at("2026-12-26T14:30:00Z") }).where(eq(deliveries.kind, "update"));
    w.epic.findings = [];
    await w.pass("2026-12-26T14:05:00Z");
    await w.pass("2026-12-26T14:45:00Z");
    expect(w.mail.to("channel").at(-1)!.message.html).toContain("<s>");
    expect(w.mail.to("channel")).toHaveLength(2);
  });

  it("recovers a message that was being sent when the process died", async () => {
    const w = await start();
    w.mail.next("channel", "crash");
    const result = await w.pass();
    expect(result.ok).toBe(false);
    const [stuck] = await store.db.select().from(deliveries);
    expect(stuck.status).toBe("sending");
    await w.pass("2026-12-25T16:20:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);
  });

  it("does not announce a game that ended while Telegram was down", async () => {
    const w = await start();
    w.mail.next("channel", { ok: false, error: "Bad Gateway" });
    await w.pass();
    w.epic.findings = [];
    await w.pass("2026-12-26T16:05:00Z");
    expect(w.mail.to("channel")).toHaveLength(0);
  });

  it("tells the owner when the channel turns the bot away", async () => {
    const w = await start();
    w.mail.next("channel", { ok: false, error: "Forbidden: bot is not a member of the channel chat", permanent: true });
    await w.pass();
    expect(w.mail.to("owner")).toHaveLength(1);
    expect(w.mail.to("owner")[0].message.html).toContain("not a member");
  });

  it("writes messages without sending them outside production", async () => {
    const w = await start();
    w.deps.mayPost = false;
    const result = await w.pass();
    expect(w.mail.arrived).toHaveLength(0);
    expect(result.report.notes.join()).toContain("not the live bot");
    expect((await store.db.select().from(deliveries))[0].status).toBe("dry");
  });

  it("reaches many people in one check, with the channel first and each person's messages in order", async () => {
    const w = await start();
    w.gamerpower.findings = [rulebound];
    await store.db.insert(subscribers).values(
      Array.from({ length: 60 }, (_, i) => ({ kind: "telegram" as const, address: String(i), level: "all" as const, stores: null })),
    );
    await w.pass();
    expect(w.mail.arrived).toHaveLength(121);
    expect(w.mail.arrived.slice(0, 8).map((r) => r.outlet)).toContain("channel");
    expect(w.mail.to("sub:7").map((r) => r.message.plain.title)).toEqual(["DEATHLOOP is free", "Rulebound is free"]);
  });

  it("runs only one check at a time and recovers from an abandoned one", async () => {
    const w = await start();
    const both = await Promise.all([runPass("a", w.deps), runPass("b", w.deps)]);
    expect(both.map((r) => r.ran).sort()).toEqual([false, true]);
    expect(w.mail.to("channel")).toHaveLength(1);

    await writeState(store.db, "lease", { until: new Date(w.now().getTime() + 4 * MINUTE).toISOString() }, w.now());
    expect((await runPass("c", w.deps)).ran).toBe(false);
    w.wait(5 * MINUTE);
    expect((await runPass("d", w.deps)).ran).toBe(true);
  });
});

describe("who hears what", () => {
  const person = (address: string, level: "big" | "good" | "all", stores: ("epic" | "gog" | "itch")[] | null = null) => ({
    kind: "telegram" as const,
    address,
    level,
    stores,
  });

  it("sends personal alerts by level and store, and stops for people who left", async () => {
    const w = world("2026-12-25T16:05:00Z");
    await store.db.insert(subscribers).values([person("1", "big"), person("2", "all"), person("3", "all", ["gog"]), person("4", "good", ["epic"])]);
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    w.gamerpower.findings = [rulebound];
    await w.pass();
    const heard = (id: number) => w.mail.to(`sub:${id}`).map((r) => r.message.plain.title);
    expect(heard(1)).toHaveLength(1);
    expect(heard(2)).toHaveLength(2);
    expect(heard(3)).toHaveLength(0);
    expect(heard(4)).toHaveLength(1);

    w.mail.clear();
    w.gog.findings = [finding({ source: "gog", store: "gog", ref: "m", title: "Memoria", priceCents: 1999, url: "https://www.gog.com/en/#giveaway" })];
    await store.db.update(subscribers).set({ pausedAt: w.now() }).where(eq(subscribers.address, "2"));
    w.mail.next("sub:3", { ok: false, error: "Forbidden: bot was blocked by the user", gone: true });
    await w.pass("2026-12-25T16:20:00Z");
    expect(w.mail.to("sub:2")).toHaveLength(0);
    const [three] = await store.db.select().from(subscribers).where(eq(subscribers.address, "3"));
    expect(three.goneAt).not.toBeNull();
  });

  it("respects a change of mind made while the message was waiting", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await store.db.insert(subscribers).values([person("7", "all")]);
    w.mail.next("sub:1", { ok: false, error: "Bad Gateway" });
    await w.pass();
    await store.db.update(subscribers).set({ stores: ["gog"] });
    await w.pass("2026-12-25T16:20:00Z");
    expect(w.mail.to("sub:1")).toHaveLength(0);
  });

  it("stays quiet about a game the person already has", async () => {
    const w = world("2025-06-05T15:05:00Z");
    w.epic.findings = [deathloopAtEpic("2025-06-05", "2025-06-12")];
    await w.pass();
    const [old] = await store.db.select().from(giveaways);
    w.epic.findings = [];
    await w.pass("2025-06-12T16:05:00Z");

    const ann = await personFor(store.db, { kind: "telegram", subject: "1", label: "Ann" }, w.now());
    await addGames(store.db, ann.id, [{ giveaway: old, at: old.firstSeenAt }]);
    await store.db.insert(subscribers).values([{ ...person("1", "all"), personId: ann.id }, person("2", "all")]);
    w.mail.clear();
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await w.pass("2026-12-25T16:05:00Z");
    expect(w.mail.to("sub:1")).toHaveLength(0);
    expect(w.mail.to("sub:2")).toHaveLength(1);
    expect(w.mail.to("channel")).toHaveLength(1);
  });

  it("drops a waiting message once the person says they have the game", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    const ann = await personFor(store.db, { kind: "telegram", subject: "1", label: "Ann" }, w.now());
    await store.db.insert(subscribers).values([{ ...person("1", "all"), personId: ann.id }]);
    w.mail.next("sub:1", { ok: false, error: "Bad Gateway" });
    await w.pass();
    const [g] = await store.db.select().from(giveaways);
    await addGames(store.db, ann.id, [{ giveaway: g, at: w.now() }]);
    await w.pass("2026-12-25T16:20:00Z");
    expect(w.mail.to("sub:1")).toHaveLength(0);
    const [row] = await store.db.select().from(deliveries).where(eq(deliveries.outlet, "sub:1"));
    expect(row).toMatchObject({ status: "failed", error: "already has it" });
  });

  it("keeps Prime games to the roundup, and mentions what ends before the next one", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    w.prime.findings = [finding({ source: "prime", store: "prime", ref: "p1", title: "Bloodshed", priceCents: 2999, via: "Epic Games", url: "https://luna.amazon.com/claims/home" })];
    await w.pass();
    expect(w.mail.to("channel")).toHaveLength(1);
    await w.pass("2026-12-25T18:05:00Z");
    const roundup = w.mail.to("channel")[1].message.html;
    expect(roundup).toContain("Bloodshed");
    expect(roundup).toContain("Last chance");
    expect(roundup).toContain("DEATHLOOP");
  });

  it("does not call an old giveaway news when it first hears of it", async () => {
    const w = world("2026-12-25T17:00:00Z");
    await store.db.insert(subscribers).values(person("1", "all"));
    w.steam.set("GigaBash", { appId: 1546400, priceCents: 2499, rating: { percent: 95, count: 1384 }, imageUrl: null, blurb: null, genres: [], developer: null, released: null });
    w.gamerpower.findings = [finding({ store: "stove", title: "GigaBash", priceCents: 2499, startsAt: at("2026-01-01T08:53:18Z") })];
    await w.pass();
    expect(w.mail.arrived).toHaveLength(0);
    await w.pass("2026-12-25T18:05:00Z");
    expect(w.mail.to("channel").map((r) => r.message.plain.title)).toEqual(["Evening roundup, Fri 25 Dec"]);
    expect(w.mail.to("channel")[0].message.html).toContain("GigaBash");
  });

  it("sends a late roundup rather than none, and none when there is nothing to say", async () => {
    const w = world("2026-12-25T21:40:00Z");
    await w.pass();
    expect(w.mail.arrived).toHaveLength(0);
    w.gamerpower.findings = [rulebound];
    await w.pass("2026-12-26T21:40:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);
  });
});
