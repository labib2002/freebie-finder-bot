import { afterAll, beforeAll, beforeEach } from "vitest";
import { writeState } from "../src/db/queries.ts";
import { type PassDeps, runPass } from "../src/engine/pass.ts";
import type { Facts } from "../src/engine/rate.ts";
import type { PhonePage } from "../src/engine/sources/epic-phones.ts";
import type { ShopRecord } from "../src/engine/sources/itch.ts";
import type { Past } from "../src/engine/sources/shop-past.ts";
import { type Db, at, finding, mailbox, shop, testDb } from "./helpers.ts";

/** One database for a test file, emptied before every test. */
export function useStore() {
  const store = {} as { db: Db };
  let test: Awaited<ReturnType<typeof testDb>>;
  beforeAll(async () => {
    test = await testDb();
    store.db = test.db;
  });
  afterAll(() => test.close());
  beforeEach(async () => {
    await test.reset();
    const bot = { username: "bot", channelTitle: "Free", channelName: "free", ownerChatId: "42" };
    await writeState(test.db, "bot", bot, at("2026-12-01T00:00:00Z"));
  });
  return store;
}

export const DEATHLOOP: Facts = { appId: 1252330, priceCents: 5999, rating: { percent: 76, count: 12278 }, imageUrl: null, blurb: "Break the loop.", genres: ["Action"], developer: "Arkane Studios", released: "Sep 13, 2021" };

export function world(db: Db, start: string) {
  let clock = at(start);
  const shops = { epic: shop("epic"), gog: shop("gog"), prime: shop("prime"), lootscraper: shop("lootscraper"), gamerpower: shop("gamerpower") };
  const mail = mailbox();
  const steam = new Map<string, Facts | Error>([["DEATHLOOP", DEATHLOOP]]);
  const itch = new Map<string, ShopRecord | Error>();
  const past: Past = new Map();
  const phones: PhonePage[] = [];
  const deps: PassDeps = {
    db,
    sources: Object.values(shops).map((s) => s.source),
    fetch: () => Promise.reject(new Error("no network in tests")),
    now: () => clock,
    send: mail.send,
    mayPost: true,
    lookup: async (title) => {
      const known = steam.get(title);
      if (known instanceof Error) throw known;
      return known ?? null;
    },
    resolveLink: async () => null,
    askPast: async (_ctx, id) => (id === "epic" ? past : new Map()),
    askPhones: async () => phones,
    askItch: async (_ctx, url) => {
      const answer = itch.get(url);
      if (answer instanceof Error) throw answer;
      return answer ?? { free: true, priceCents: null, endsAt: null };
    },
    sleep: async (ms) => void (clock = new Date(clock.getTime() + ms)),
  };
  return {
    ...shops,
    mail,
    steam,
    itch,
    past,
    phones,
    deps,
    pass: async (when?: string) => {
      if (when) clock = at(when);
      const result = await runPass("test", deps);
      if (!result.ran) throw new Error("pass did not run");
      return result;
    },
    wait: (ms: number) => void (clock = new Date(clock.getTime() + ms)),
    now: () => clock,
  };
}

export const deathloopAtEpic = (day: string, next: string) =>
  finding({
    source: "epic",
    ref: "b147",
    title: "DEATHLOOP",
    url: "https://store.epicgames.com/en-US/p/deathloop",
    startsAt: at(`${day}T16:00:00Z`),
    endsAt: at(`${next}T16:00:00Z`),
    endsExact: true,
    imageUrl: "https://cdn1.epicgames.com/deathloop.jpg",
  });
export const deathloopAtGamerPower = finding({
  ref: "3911",
  title: "DEATHLOOP",
  priceCents: 5999,
  endsAt: at("2026-12-26T23:59:00Z"),
});
export const gigabash = finding({ ref: "2810", store: "stove", title: "GigaBash", priceCents: 2499, url: "https://store.onstove.com/en/games/3515" });
export const rulebound = finding({ ref: "3700", store: "itch", title: "Rulebound", priceCents: 699, url: "https://dev.itch.io/rulebound" });
