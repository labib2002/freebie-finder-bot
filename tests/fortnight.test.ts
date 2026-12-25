import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getHome, writeState } from "../src/db/queries.ts";
import { deliveries, giveaways } from "../src/db/schema.ts";
import { DAY, HOUR, localTime } from "../src/engine/clock.ts";
import { type PassDeps, runPass } from "../src/engine/pass.ts";
import type { Finding, Source, SourceId } from "../src/engine/types.ts";
import type { SendOutcome, SendRequest } from "../src/outlets/types.ts";
import { at, finding, testDb } from "./helpers.ts";

let store: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => void (store = await testDb()));
afterAll(() => store.close());

function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Planned {
  title: string;
  shop: "epic" | "gog" | "itch";
  from: Date;
  until: Date;
  priceCents: number;
}

const START = at("2026-12-14T00:00:00Z");
const DAYS = 14;
const END = new Date(START.getTime() + DAYS * DAY);
const day = (n: number, hour = 0) => new Date(START.getTime() + n * DAY + hour * HOUR);

function calendar(random: () => number): Planned[] {
  const plan: Planned[] = [];
  for (let n = 0; n < DAYS; n++) {
    // The same game twice, as in Epic's holiday sale: day 2 and day 9.
    const title = n === 2 || n === 9 ? "Twice Given" : `Daily Game ${n}`;
    plan.push({ title, shop: "epic", from: day(n, 16), until: day(n + 1, 16), priceCents: 3999 });
  }
  plan.push({ title: "Gog Gift", shop: "gog", from: day(4, 14), until: day(7, 14), priceCents: 1999 });
  for (let i = 0; i < 14; i++) {
    const from = Math.floor(random() * 10);
    plan.push({ title: `Small Game ${i}`, shop: "itch", from: day(from, Math.floor(random() * 24)), until: day(from + 1 + Math.floor(random() * 5), 23.98), priceCents: 299 });
  }
  return plan;
}

const slug = (title: string) => title.toLowerCase().replace(/\W+/g, "-");
const official = (p: Planned): Finding =>
  finding({
    source: p.shop as SourceId,
    ref: slug(p.title),
    store: p.shop,
    title: p.title,
    url: p.shop === "epic" ? `https://store.epicgames.com/en-US/p/${slug(p.title)}` : "https://www.gog.com/en/#giveaway",
    startsAt: p.from,
    endsAt: p.until,
    endsExact: true,
  });
const listed = (p: Planned): Finding =>
  finding({
    ref: `${p.title} ${p.from.toISOString()}`,
    store: p.shop,
    title: p.title.toUpperCase(),
    url: `https://www.gamerpower.com/open/${slug(p.title)}`,
    priceCents: p.priceCents,
    startsAt: p.from,
    endsAt: at(`${p.until.toISOString().slice(0, 10)}T23:59:00Z`),
  });

it("runs through two weeks of holidays, outages and Telegram hiccups without missing or repeating anything", { timeout: 110_000 }, async () => {
  const random = seeded(20261225);
  const plan = calendar(random);
  let now = START;

  const outages: Record<string, [Date, Date][]> = {
    epic: [[day(3, 15), day(3, 21)]],
    gog: [[day(5), day(6, 12)]],
    gamerpower: [[day(6), day(7, 6)], [day(11, 10), day(11, 13)]],
  };
  const source = (id: SourceId, shelf: () => Finding[]): Source => ({
    id,
    label: id,
    official: id !== "gamerpower",
    collect: async () => {
      if (outages[id].some(([from, until]) => now >= from && now < until)) throw new Error(`${id} answered 503`);
      return { findings: shelf(), upcoming: [] };
    },
  });
  const open = (p: Planned) => now >= p.from && now < p.until;
  const sources = [
    source("epic", () => plan.filter((p) => p.shop === "epic" && open(p)).map(official)),
    source("gog", () => plan.filter((p) => p.shop === "gog" && open(p)).map(official)),
    // Hears of games two hours late and forgets them only at the end of the day.
    source("gamerpower", () =>
      plan
        .filter((p) => now.getTime() >= p.from.getTime() + 2 * HOUR && now < at(`${p.until.toISOString().slice(0, 10)}T23:59:00Z`))
        .map(listed),
    ),
  ];

  const posts = new Map<string, { at: Date; request: SendRequest; now: string }>();
  const edits: { id: string; at: Date; html: string }[] = [];
  const toOwner: string[] = [];
  let id = 0;
  const send = async (request: SendRequest): Promise<SendOutcome> => {
    const luck = random();
    if (luck < 0.05) return { ok: false, error: "Bad Gateway" };
    if (luck < 0.08) return { ok: false, error: "Too Many Requests", retryAfterMs: 3000 };
    const { message, outlet } = request;
    if (outlet === "owner") toOwner.push(message.html);
    else if (message.editMessageId) {
      const post = posts.get(message.editMessageId);
      if (!post) return { ok: false, error: "message to edit not found", permanent: true };
      post.now = message.html;
      edits.push({ id: message.editMessageId, at: now, html: message.html });
      return { ok: true, messageId: message.editMessageId };
    } else posts.set(String(++id), { at: now, request, now: message.html });
    return { ok: true, messageId: String(id) };
  };

  const deps: PassDeps = {
    db: store.db,
    sources,
    fetch: () => Promise.reject(new Error("no network in tests")),
    now: () => now,
    send,
    mayPost: true,
    lookup: async (title) =>
      /daily|twice/i.test(title) ? { appId: 1, priceCents: 3999, rating: { percent: 88, count: 9000 }, imageUrl: null, blurb: null, genres: [], developer: null, released: null } : null,
    resolveLink: async () => null,
    askItch: async () => ({ free: true, priceCents: null, endsAt: null }),
    askPast: async () => new Map(),
    askPhones: async () => [],
    sleep: async () => {},
  };
  await writeState(store.db, "bot", { username: "b", channelTitle: "c", channelName: "c", ownerChatId: "1" }, START);

  for (; now < END; now = new Date(now.getTime() + HOUR)) {
    const result = await runPass("test", deps);
    expect(result).toMatchObject({ ran: true, ok: true });
    const live = (await getHome(store.db, now)).live;
    expect(live.filter((g) => g.endsAt && g.endsAt <= now)).toEqual([]);
    expect(new Set(live.map((g) => g.titleKey)).size).toBe(live.length);
  }

  const single = [...posts.values()].filter((p) => p.request.message.button);
  const roundups = [...posts.values()].filter((p) => p.request.message.html.includes("Evening roundup"));
  const announced = (title: string) => single.filter((p) => p.request.message.plain.title.toLowerCase() === `${title.toLowerCase()} is free`);

  const shown = plan.filter((p) => p.shop !== "itch" && p.from < new Date(END.getTime() - 3 * HOUR));
  for (const p of shown) {
    const times = shown.filter((other) => other.title === p.title).length;
    expect(announced(p.title), p.title).toHaveLength(times);
  }
  expect(single).toHaveLength(shown.length);
  expect(announced("Twice Given")[1].request.message.html).toContain("It was also free in December 2026, so you may already have it.");

  // An hour late at most, except for the game that appeared while Epic was down: GamerPower or the end of the outage reveals it.
  for (const p of shown) {
    const post = announced(p.title).find((x) => x.at >= p.from && x.at < p.until)!;
    const late = (post.at.getTime() - p.from.getTime()) / HOUR;
    expect(late, p.title).toBeLessThanOrEqual(p.title === "Daily Game 3" ? 5 : 2);
  }

  // Everything that ended is struck through in the channel, and nothing else is.
  for (const p of shown) {
    const post = announced(p.title).find((x) => x.at >= p.from && x.at < p.until)!;
    const over = p.until <= new Date(END.getTime() - 3 * HOUR);
    if (over) expect(post.now, p.title).toContain("<s>");
    else if (p.until > END) expect(post.now, p.title).not.toContain("<s>");
  }

  const days = roundups.map((p) => localTime(p.at).date);
  expect(new Set(days).size).toBe(days.length);
  expect(days.length).toBeGreaterThanOrEqual(8);
  for (const p of plan.filter((x) => x.shop === "itch")) {
    const mentions = roundups.filter((r) => r.request.message.html.toLowerCase().includes(`>${p.title.toLowerCase()}<`));
    expect(mentions.length, p.title).toBeLessThanOrEqual(1);
  }

  const outageNotices = toOwner.filter((html) => html.includes("has not answered"));
  const fixedNotices = toOwner.filter((html) => html.includes("working again"));
  expect(outageNotices.length).toBe(fixedNotices.length);
  expect(outageNotices.length).toBeGreaterThanOrEqual(2);

  const rows = await store.db.select().from(giveaways).where(eq(giveaways.titleKey, "twice-given"));
  expect(rows).toHaveLength(2);
  expect((await store.db.select().from(deliveries)).filter((d) => d.status === "sending")).toEqual([]);
});
