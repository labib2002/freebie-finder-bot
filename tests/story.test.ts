import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getHome, getStatus, lastPassAt } from "../src/db/queries.ts";
import { giveaways, passes, sourceHealth, subscribers } from "../src/db/schema.ts";
import { config } from "../src/config.ts";
import { DAY, HOUR } from "../src/engine/clock.ts";
import type { ShopRecord } from "../src/engine/sources/itch.ts";
import type { EpicPage } from "../src/engine/types.ts";
import { foundByGamerPower } from "../src/format.ts";
import { at, finding } from "./helpers.ts";
import { DEATHLOOP, deathloopAtEpic, deathloopAtGamerPower, gigabash, rulebound, useStore, world as newWorld } from "./world.ts";

const store = useStore();
const world = (start: string) => newWorld(store.db, start);

describe("the life of a giveaway", () => {
  it("is announced once, corrected when it ends, and announced again the next time", async () => {
    const w = world("2026-12-25T15:50:00Z");
    w.gamerpower.findings = [rulebound];
    await w.pass();
    expect(w.mail.arrived).toHaveLength(0);

    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    w.gamerpower.findings = [rulebound, deathloopAtGamerPower];
    await w.pass("2026-12-25T16:05:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);
    const [post] = w.mail.to("channel");
    expect(post.message.html).toContain("DEATHLOOP");
    expect(post.message.html).toContain("$59.99");
    expect(post.message.html).toContain("Sat 26 Dec at 18:00");
    expect(post.message.silent).toBe(false);

    await w.pass("2026-12-25T16:20:00Z");
    await w.pass("2026-12-25T16:35:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);

    await w.pass("2026-12-25T18:05:00Z");
    expect(w.mail.to("channel")).toHaveLength(2);
    const roundup = w.mail.to("channel")[1].message;
    expect(roundup.html).toContain("Rulebound");
    expect(roundup.html).not.toContain("DEATHLOOP");
    expect(roundup.silent).toBe(true);
    await w.pass("2026-12-25T18:20:00Z");
    expect(w.mail.to("channel")).toHaveLength(2);

    // Epic took it down on time. GamerPower keeps listing it until midnight.
    w.mail.clear();
    w.epic.findings = [];
    await w.pass("2026-12-26T16:05:00Z");
    expect(w.mail.arrived).toHaveLength(1);
    expect(w.mail.arrived[0].message).toMatchObject({ editMessageId: "101", editHasPhoto: true });
    expect(w.mail.arrived[0].message.html).toContain("<s>DEATHLOOP</s>");
    await w.pass("2026-12-26T16:20:00Z");
    await w.pass("2026-12-26T17:20:00Z");
    expect(w.mail.arrived).toHaveLength(1);
    expect((await getHome(store.db, w.now())).live.map((g) => g.title)).toEqual(["Rulebound"]);

    // The old bot stayed silent here for good.
    w.mail.clear();
    w.gamerpower.findings = [rulebound];
    w.epic.findings = [deathloopAtEpic("2027-06-10", "2027-06-17")];
    await w.pass("2027-06-10T16:05:00Z");
    const [again] = w.mail.to("channel");
    expect(again.message.html).toContain("DEATHLOOP");
    expect(again.message.html).toContain("December 2026");
    const rows = await store.db.select().from(giveaways).where(eq(giveaways.titleKey, "deathloop"));
    expect(rows.map((r) => r.slug)).toEqual(["deathloop-epic", "deathloop-epic-2"]);
  });

  it("remembers giveaways from before this project existed", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.past.set("deathloop", [
      { from: "2026-12-25", to: "2026-12-26" },
      { from: "2025-06-05", to: "2025-06-12" },
    ]);
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await w.pass();
    const [g] = await store.db.select().from(giveaways);
    expect(g.earlier).toEqual([{ from: "2025-06-05", to: "2025-06-12" }]);
    expect(w.mail.to("channel")[0].message.html).toContain("It was also free in June 2025, so you may already have it.");
  });

  it("looks in the records of every shop, and asks each of them only once", async () => {
    const w = world("2026-12-25T16:05:00Z");
    const asked: string[] = [];
    let down = "prime";
    w.deps.askPast = async (_ctx, id) => {
      asked.push(id);
      if (id === down) throw new Error(`${id} answered 503`);
      if (id === "epic") return new Map([["deathloop", [{ from: "2025-06-05", to: "2025-06-12" }]]]);
      if (id === "prime") return new Map([["deathloop", [{ from: "2023-12-07", to: "2024-01-10" }]], ["unrailed", [{ from: "2026-12-22", to: "2027-01-25" }]]]);
      return new Map();
    };
    const unrailed = finding({ source: "prime", store: "prime", title: "Unrailed!", url: "https://luna.amazon.com/claims", startsAt: at("2026-12-22T00:00:00Z") });
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    w.prime.findings = [unrailed];
    w.gamerpower.findings = [rulebound];
    const first = await w.pass();
    expect(first.report.notes).toEqual(["past giveaways: prime answered 503"]);
    expect(asked.sort()).toEqual(["epic", "epic-phones", "gog", "prime", "steam"]);
    const known = async () => Object.fromEntries((await store.db.select().from(giveaways)).map((g) => [g.titleKey, g.earlier]));
    expect(await known()).toEqual({ deathloop: [{ from: "2025-06-05", to: "2025-06-12" }], rulebound: [], unrailed: null });

    down = "";
    asked.length = 0;
    await w.pass("2026-12-25T16:20:00Z");
    expect(asked).toEqual(["prime"]);
    expect((await known()).unrailed).toEqual([]);

    asked.length = 0;
    w.gamerpower.findings.push(finding({ store: "steam", title: "Deathloop", url: "https://store.steampowered.com/app/1252330" }));
    await w.pass("2026-12-25T16:35:00Z");
    expect(asked).toEqual([]);
    const [steam] = await store.db.select().from(giveaways).where(eq(giveaways.store, "steam"));
    expect(steam).toMatchObject({
      earlier: [{ from: "2025-06-05", to: "2025-06-12", store: "epic" }, { from: "2023-12-07", to: "2024-01-10", store: "prime" }],
      freeBeforeAt: null,
    });
  });

  it("posts all the same when the list of past giveaways does not answer", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.deps.askPast = async () => {
      throw new Error("503");
    };
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await w.pass();
    expect(w.mail.to("channel")).toHaveLength(1);
    const [waiting] = await store.db.select().from(giveaways);
    expect(waiting.earlier).toBeNull();
    w.deps.askPast = async () => new Map();
    await w.pass("2026-12-25T16:20:00Z");
    const [asked] = await store.db.select().from(giveaways);
    expect(asked.earlier).toEqual([]);
    expect(w.mail.arrived).toHaveLength(1);
  });

  it("posts a phone game at once, and fills in its direct links when they are known", async () => {
    const w = world("2026-12-24T16:20:00Z");
    const epicPage = (slug: string) => `https://store.epicgames.com/en-US/p/${slug}`;
    let asked = 0;
    w.deps.askPhones = async () => {
      asked++;
      if (asked === 1) throw new Error("503");
      return w.phones;
    };
    w.steam.set("Calico", { ...DEATHLOOP, appId: 1112890, priceCents: 1199, rating: { percent: 88, count: 2721 } });
    const calico = { ref: "3909", title: "Calico", device: "mobile", platforms: ["android", "ios"], priceCents: 1199 } as const;
    w.gamerpower.findings = [
      finding({ ...calico, platforms: [...calico.platforms], url: "https://store.epicgames.com/en-US/mobile", endsAt: at("2026-12-31T23:59:00Z") }),
    ];
    const first = await w.pass();
    expect(first.ok).toBe(true);
    expect(first.report.notes).toEqual(["phone games: 503"]);
    expect(w.mail.arrived).toHaveLength(1);
    expect(w.mail.arrived[0].message.button).toEqual({ text: "Claim it on your phone", url: `${config.appUrl}/g/calico-epic` });

    w.phones.push({ titleKey: "horn", platform: "android", slug: "horn-android-5df7e3", listed: "2026-12-11" });
    await w.pass("2026-12-24T16:35:00Z");
    expect(asked).toBe(1);
    await w.pass("2026-12-24T17:35:00Z");
    expect(asked).toBe(2);
    expect(w.mail.arrived).toHaveLength(1);

    w.phones.unshift(
      { titleKey: "calico", platform: "android", slug: "calico-android-83faf9", listed: "2026-12-25" },
      { titleKey: "calico", platform: "ios", slug: "calico-ios-868e00", listed: "2026-12-25" },
    );
    await w.pass("2026-12-25T00:20:00Z");
    expect(w.mail.arrived).toHaveLength(2);
    expect(w.mail.arrived[1].message).toMatchObject({
      editMessageId: "101",
      button: { text: "Claim for Android", url: epicPage("calico-android-83faf9") },
      more: [{ text: "Claim for iPhone", url: epicPage("calico-ios-868e00") }],
    });
    await w.pass("2026-12-25T01:35:00Z");
    expect(asked).toBe(3);
    expect(w.mail.arrived).toHaveLength(2);
  });

  const calicoAtEpic = (...pages: EpicPage[]) =>
    finding({
      source: "lootscraper",
      ref: "calico",
      title: "Calico",
      device: "mobile",
      platforms: pages.map((page) => page.platform),
      url: `https://store.epicgames.com/en-US/p/${pages[0].slug}`,
      endsAt: at("2026-12-31T16:00:00Z"),
      endsExact: true,
      pages,
    });

  it("claims a phone game directly from the first message on, and adds the other phone when it follows", async () => {
    const w = world("2026-12-24T16:07:00Z");
    const android = { platform: "android", slug: "calico-android-83faf9" } as const;
    const ios = { platform: "ios", slug: "calico-ios-868e00" } as const;
    w.gamerpower.findings = [
      finding({ title: "Calico", device: "mobile", platforms: ["android", "ios"], priceCents: 1199, url: "https://store.epicgames.com/en-US/mobile", endsAt: at("2026-12-31T23:59:00Z") }),
    ];
    w.lootscraper.findings = [calicoAtEpic(android)];
    await w.pass();
    await w.pass("2026-12-24T17:10:00Z");
    expect(w.mail.arrived).toHaveLength(1);
    expect(w.mail.arrived[0].message.button).toEqual({ text: "Claim for Android", url: "https://store.epicgames.com/en-US/p/calico-android-83faf9" });
    expect(w.mail.arrived[0].message.html).toContain("Ends Thu 31 Dec at 18:00 Cairo time");

    w.lootscraper.findings = [calicoAtEpic(android, ios)];
    await w.pass("2026-12-24T17:25:00Z");
    await w.pass("2026-12-24T17:40:00Z");
    expect(w.mail.arrived).toHaveLength(2);
    expect(w.mail.arrived[1].message).toMatchObject({
      editMessageId: "101",
      button: { text: "Claim for Android" },
      more: [{ text: "Claim for iPhone", url: "https://store.epicgames.com/en-US/p/calico-ios-868e00" }],
    });

    w.lootscraper.findings = [];
    await w.pass("2026-12-31T16:05:00Z");
    expect(w.mail.arrived).toHaveLength(3);
    await w.pass("2026-12-31T16:20:00Z");
    expect(w.mail.arrived).toHaveLength(3);
    expect((await store.db.select().from(giveaways)).map((g) => Boolean(g.endedAt))).toEqual([true]);
  });

  it("turns the pages into one order when the order numbers follow, and corrects each message once", async () => {
    const w = world("2026-12-24T16:07:00Z");
    const [ann] = await store.db.insert(subscribers).values({ kind: "telegram", address: "1", level: "all" }).returning();
    const android = { platform: "android", slug: "calico-android-83faf9" } as const;
    const ios = { platform: "ios", slug: "calico-ios-868e00" } as const;
    const checkout = (...ids: string[]) => `https://store.epicgames.com/purchase?${ids.map((id) => `offers=1-ns-${id}`).join("&")}`;
    const asked: string[] = [];
    const known = new Set<string>();
    w.deps.askOrder = async (_ctx, { slug, platform, title }) => {
      asked.push(slug);
      return known.has(slug) && title === "Calico" ? { namespace: "ns", id: platform, platform } : null;
    };
    w.steam.set("Calico", { ...DEATHLOOP, appId: 1112890, priceCents: 1199, rating: { percent: 88, count: 2721 } });
    w.lootscraper.findings = [calicoAtEpic(android, ios)];
    await w.pass();
    expect(w.mail.arrived.map((letter) => letter.outlet).sort()).toEqual(["channel", `sub:${ann.id}`]);
    expect(w.mail.arrived[0].message.button?.url).toBe("https://store.epicgames.com/en-US/p/calico-android-83faf9");
    expect(asked).toEqual([android.slug, ios.slug]);

    known.add(android.slug);
    await w.pass("2026-12-24T16:22:00Z");
    expect(w.mail.arrived).toHaveLength(4);
    expect(w.mail.to("channel")[1].message).toMatchObject({
      editMessageId: expect.any(String),
      button: { text: "Claim for Android", url: checkout("android") },
      more: [{ text: "Claim for iPhone", url: "https://store.epicgames.com/en-US/p/calico-ios-868e00" }, { text: "Store page" }],
    });

    known.add(ios.slug);
    w.deps.askOrder = async (_ctx, { slug, platform }) => {
      if (slug === android.slug) throw new Error("asked again");
      return { namespace: "ns", id: platform, platform };
    };
    await w.pass("2026-12-24T16:37:00Z");
    await w.pass("2026-12-24T16:52:00Z");
    expect(w.mail.arrived).toHaveLength(6);
    for (const outlet of ["channel", `sub:${ann.id}`]) {
      expect(w.mail.to(outlet)[2].message).toMatchObject({
        button: { text: "Claim for Android", url: checkout("android") },
        more: [{ text: "Claim for iPhone", url: checkout("ios") }, { text: "Claim both", url: checkout("android", "ios") }, { text: "Store page" }],
      });
    }
  });

  it("finds out once where Epic does not sell a game, and keeps it", async () => {
    const w = world("2026-12-25T16:05:00Z");
    const windows = { namespace: "ns", id: "loop", platform: "windows" } as const;
    const asked: string[] = [];
    let down = true;
    w.deps.askCountries = async (_ctx, id) => {
      asked.push(id);
      if (down) throw new Error("api.egdata.app answered 503");
      return id === "loop" ? ["RU"] : null;
    };
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-26"), offers: [windows] }];
    const first = await w.pass();
    expect(first).toMatchObject({ ok: true, report: { notes: ["countries: api.egdata.app answered 503"] } });
    expect(w.mail.to("channel")[0].message.html).not.toContain("Not available");

    down = false;
    await w.pass("2026-12-25T16:20:00Z");
    await w.pass("2026-12-25T16:35:00Z");
    expect(asked).toEqual(["loop", "loop"]);
    const [g] = await store.db.select().from(giveaways);
    expect(g.offers).toEqual([{ ...windows, notIn: ["RU"] }]);
    expect(w.mail.to("channel")).toHaveLength(1);

    // The first message is corrected for the new deadline, and tells the country as well.
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-27"), offers: [windows, { ...windows, id: "phone", platform: "android" }] }];
    await w.pass("2026-12-25T16:50:00Z");
    expect(asked).toEqual(["loop", "loop", "phone"]);
    expect((await store.db.select().from(giveaways))[0].offers).toEqual([{ ...windows, notIn: ["RU"] }, { ...windows, id: "phone", platform: "android" }]);

    // Another edition takes the place of the first one, so its countries are not the same any more.
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-28"), offers: [{ ...windows, id: "deluxe" }] }];
    await w.pass("2026-12-25T17:05:00Z");
    expect((await store.db.select().from(giveaways))[0].offers![0]).toEqual({ ...windows, id: "deluxe" });
  });

  it("asks for the countries again after some hours, because Epic can add some", async () => {
    const w = world("2026-12-25T16:05:00Z");
    const windows = { namespace: "ns", id: "loop", platform: "windows" } as const;
    let asked = 0;
    let answer: string[] | null = ["RU", "SA"];
    w.deps.askCountries = async () => {
      asked++;
      return answer;
    };
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-27"), offers: [windows] }];
    const closed = async () => (await store.db.select().from(giveaways))[0].offers![0].notIn;
    await w.pass();
    answer = null;
    await w.pass("2026-12-25T21:50:00Z");
    expect(asked).toBe(1);
    await w.pass("2026-12-25T22:20:00Z");
    expect(asked).toBe(2);
    expect(await closed()).toEqual(["RU", "SA"]);
    answer = ["RU"];
    await w.pass("2026-12-26T04:35:00Z");
    expect(asked).toBe(3);
    expect(await closed()).toEqual(["RU"]);
  });

  it("tells where a game is not available, also in a corrected message", async () => {
    const w = world("2026-12-25T16:05:00Z");
    const windows = { namespace: "ns", id: "loop", platform: "windows" } as const;
    w.deps.askCountries = async () => ["SA", "RU"];
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-26"), offers: [windows] }];
    await w.pass();
    expect(w.mail.to("channel")[0].message.html).toContain("Not available in Russia and Saudi Arabia.");
    w.epic.findings = [{ ...deathloopAtEpic("2026-12-25", "2026-12-27"), offers: [windows] }];
    await w.pass("2026-12-25T16:20:00Z");
    expect(w.mail.to("channel")[1].message).toMatchObject({ editMessageId: expect.any(String), html: expect.stringContaining("Not available in Russia and Saudi Arabia.") });
  });

  it("opens Epic's checkout from the first message on, also for a giveaway that only GamerPower lists", async () => {
    const w = world("2026-12-25T17:10:00Z");
    const url = "https://store.epicgames.com/p/the-seven-enchantments-374db8";
    let down = true;
    w.deps.askOrder = async (_ctx, { platform }) => {
      if (down) throw new Error("api.egdata.app answered 503");
      return { namespace: "432a", id: "bda7", platform };
    };
    w.deps.lookup = async () => ({ ...DEATHLOOP, priceCents: 999, rating: { percent: 90, count: 600 } });
    w.gamerpower.findings = [finding({ title: "The Seven Enchantments", url, priceCents: 999, endsAt: at("2026-12-29T23:59:00Z") })];
    const first = await w.pass();
    expect(first.ok).toBe(true);
    expect(first.report.notes).toEqual(["order numbers: api.egdata.app answered 503"]);
    expect(w.mail.arrived[0].message.button).toEqual({ text: "Claim on Epic Games", url });

    down = false;
    await w.pass("2026-12-25T17:25:00Z");
    await w.pass("2026-12-25T17:40:00Z");
    expect(w.mail.arrived).toHaveLength(2);
    expect(w.mail.arrived[1].message).toMatchObject({
      editMessageId: "101",
      button: { text: "Claim on Epic Games", url: "https://store.epicgames.com/purchase?offers=1-432a-bda7" },
      more: [{ text: "Store page", url }],
    });

    w.gamerpower.findings.push(finding({ title: "Bunnyhop", url: "https://store.epicgames.com/p/bunnyhop-a179fb", priceCents: 499 }));
    await w.pass("2026-12-25T17:50:00Z");
    expect(w.mail.arrived[2].message.button?.url).toMatch(/purchase/);
    expect(w.mail.arrived).toHaveLength(3);
  });

  it("counts a phone game once when GamerPower knew it first under a shorter title", async () => {
    const w = world("2026-10-22T15:10:00Z");
    const home = { title: "Home", device: "mobile", platforms: ["android"], url: "https://store.epicgames.com/en-US/mobile" } as const;
    w.gamerpower.findings = [finding({ ...home, platforms: [...home.platforms], ref: "3700", priceCents: 1599 })];
    await w.pass();
    await w.pass("2026-10-22T16:15:00Z");
    expect(w.mail.arrived).toHaveLength(1);

    const page = { platform: "android", slug: "home-android-9ba07f" } as const;
    w.lootscraper.findings = [
      finding({ source: "lootscraper", ref: "home-a-unique-horror-adventure", title: "Home: A Unique Horror Adventure", device: "mobile", platforms: ["android"], url: "https://store.epicgames.com/en-US/p/home-android-9ba07f", pages: [page] }),
    ];
    await w.pass("2026-10-22T16:30:00Z");
    w.gamerpower.findings = [];
    await w.pass("2026-10-22T16:45:00Z");
    expect(await store.db.select().from(giveaways)).toMatchObject([{ title: "Home: A Unique Horror Adventure", pages: [page], endedAt: null }]);
    expect(w.mail.arrived).toHaveLength(2);
    expect(w.mail.arrived[1].message).toMatchObject({ editMessageId: "101", button: { url: "https://store.epicgames.com/en-US/p/home-android-9ba07f" } });
  });

  it("fills them into Telegram alerts too, but mails nobody twice", async () => {
    const w = world("2026-12-24T16:20:00Z");
    const [ann] = await store.db
      .insert(subscribers)
      .values([
        { kind: "telegram", address: "1", level: "all" },
        { kind: "email", address: "ben@example.com", level: "all" },
        { kind: "telegram", address: "3", level: "all" },
      ])
      .returning();
    w.steam.set("Calico", { ...DEATHLOOP, appId: 1112890, priceCents: 1199, rating: { percent: 88, count: 2721 } });
    w.gamerpower.findings = [
      finding({ ref: "3909", title: "Calico", device: "mobile", platforms: ["android"], priceCents: 1199, url: "https://store.epicgames.com/en-US/mobile", endsAt: at("2026-12-31T23:59:00Z") }),
    ];
    await w.pass();
    expect(w.mail.arrived).toHaveLength(4);
    await store.db.update(subscribers).set({ pausedAt: w.now() }).where(eq(subscribers.address, "3"));

    w.phones.push({ titleKey: "calico", platform: "android", slug: "calico-android-83faf9", listed: "2026-12-25" });
    await w.pass("2026-12-25T00:20:00Z");
    expect(w.mail.arrived.slice(4).map((letter) => letter.outlet).sort()).toEqual(["channel", `sub:${ann.id}`]);
    const [first, corrected] = w.mail.to(`sub:${ann.id}`);
    expect(first.message.button?.url).toBe(`${config.appUrl}/g/calico-epic`);
    expect(corrected.message.editMessageId).toBeTruthy();
    expect(corrected.message.button?.url).toBe("https://store.epicgames.com/en-US/p/calico-android-83faf9");
  });

  it("corrects the message when the deadline moves", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await w.pass();
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-28")];
    await w.pass("2026-12-26T10:00:00Z");
    expect(w.mail.arrived).toHaveLength(2);
    expect(w.mail.arrived[1].message.editMessageId).toBe("101");
    expect(w.mail.arrived[1].message.html).toContain("Mon 28 Dec");
    await w.pass("2026-12-26T10:15:00Z");
    expect(w.mail.arrived).toHaveLength(2);
  });

  it("does not repeat itself when a source renames the game", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.gog.findings = [finding({ source: "gog", store: "gog", ref: "memoria", title: "Memoria", url: "https://www.gog.com/en/#giveaway" })];
    await w.pass();
    w.gog.findings = [{ ...w.gog.findings[0], title: "Memoria Special Edition" }];
    await w.pass("2026-12-25T10:15:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);
    expect((await getHome(store.db, w.now())).live.map((g) => g.title)).toEqual(["Memoria Special Edition"]);
  });

  it("joins two entries once it learns they are the same, without a second message", async () => {
    const w = world("2026-12-25T10:00:00Z");
    const epic = finding({ source: "epic", ref: "x1", title: "Some Game", url: "https://store.epicgames.com/en-US/p/some-game" });
    const other = finding({ ref: "77", title: "Some Game: Definitive Edition", priceCents: 2999 });
    w.epic.findings = [epic];
    w.gamerpower.findings = [other];
    await w.pass();
    const before = w.mail.to("channel").length;
    w.gamerpower.findings = [{ ...other, url: "https://store.epicgames.com/en-US/p/some-game" }];
    await w.pass("2026-12-25T10:15:00Z");
    await w.pass("2026-12-25T12:15:00Z");
    expect(w.mail.to("channel")).toHaveLength(before);
    expect((await getHome(store.db, w.now())).live).toHaveLength(1);

    // Both messages that went out are corrected when it ends.
    w.mail.clear();
    w.epic.findings = [];
    w.gamerpower.findings = [];
    await w.pass("2026-12-27T10:00:00Z");
    expect(w.mail.to("channel").map((r) => r.message.editMessageId).sort()).toEqual(["101", "102"]);
  });

  it("never shows an expired game, even when no check has run since", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await w.pass();
    expect((await getHome(store.db, at("2026-12-26T15:59:00Z"))).live).toHaveLength(1);
    expect((await getHome(store.db, at("2026-12-26T16:00:01Z"))).live).toHaveLength(0);
  });
});

describe("when shops misbehave", () => {
  it("does not end giveaways because a source is down, and does when it is back without them", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.gamerpower.findings = [gigabash];
    await w.pass();
    w.gamerpower.down = "www.gamerpower.com answered 503";
    await w.pass("2026-12-28T10:00:00Z");
    expect((await getHome(store.db, w.now())).live).toHaveLength(1);
    w.gamerpower.down = null;
    w.gamerpower.findings = [];
    await w.pass("2026-12-28T10:15:00Z");
    expect((await getHome(store.db, w.now())).live).toHaveLength(0);
  });

  it("trusts the end a shop named itself for as long as that shop does not answer", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-31")];
    w.gamerpower.findings = [deathloopAtGamerPower];
    await w.pass();
    w.epic.down = "store-site-backend-static.ak.epicgames.com answered 503";
    w.gamerpower.findings = [];
    await w.pass("2026-12-30T10:00:00Z");
    expect((await getHome(store.db, w.now())).live).toHaveLength(1);
    await w.pass("2026-12-31T16:05:00Z");
    expect((await getHome(store.db, w.now())).live).toHaveLength(0);
  });

  it("does not follow the same dead link in every check", async () => {
    const w = world("2026-12-25T10:00:00Z");
    const followed: string[] = [];
    w.deps.resolveLink = async (_ctx, url) => {
      followed.push(url);
      return null;
    };
    w.gamerpower.findings = [finding({ title: "Hidden Shop", store: "other" })];
    await w.pass();
    await w.pass("2026-12-25T10:15:00Z");
    expect(followed).toHaveLength(1);
    await w.pass("2026-12-25T16:15:00Z");
    expect(followed).toHaveLength(2);
  });

  it("keeps the list current and reaches the owner when Telegram fails during setup", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.deps.setup = () => Promise.reject(new Error("Telegram getMe failed (502): Bad Gateway"));
    w.epic.findings = [finding({ source: "epic", title: "Broken", endsAt: new Date("soon") })];
    const result = await w.pass();
    expect(result.ok).toBe(false);
    expect(await lastPassAt(store.db)).toEqual(w.now());
    expect(w.mail.to("owner")).toHaveLength(1);
  });

  it("tells the owner once after six hours, and once when it is fixed", async () => {
    const w = world("2026-12-25T00:00:00Z");
    await w.pass();
    w.gog.down = "sections.gog.com answered 403";
    for (let hour = 1; hour <= 12; hour++) await w.pass(`2026-12-25T${String(hour).padStart(2, "0")}:00:00Z`);
    expect(w.mail.to("owner")).toHaveLength(1);
    expect(w.mail.to("owner")[0].message.html).toContain("answered 403");
    expect(w.mail.to("owner")[0].ownerChatId).toBe("42");
    w.gog.down = null;
    await w.pass("2026-12-25T13:00:00Z");
    await w.pass("2026-12-25T14:00:00Z");
    expect(w.mail.to("owner")).toHaveLength(2);
    expect(w.mail.to("owner")[1].message.html).toContain("working again");
  });

  it("notices a source that answers but never has anything", async () => {
    const w = world("2026-12-01T10:00:00Z");
    w.gamerpower.findings = [rulebound];
    w.epic.findings = [deathloopAtEpic("2026-12-01", "2026-12-02")];
    await w.pass();
    w.epic.findings = [];
    await w.pass("2026-12-08T10:00:00Z");
    expect(w.mail.to("owner")).toHaveLength(0);
    await w.pass("2026-12-10T11:00:00Z");
    const notices = w.mail.to("owner").map((letter) => letter.message.html);
    expect(notices).toHaveLength(2);
    expect(notices[0]).toContain("Epic Games Store answers, but has listed nothing");
    expect(notices[1]).toContain("LootScraper answers, but has listed nothing");
  });

  it("does not flood the channel when a feed goes mad", async () => {
    const w = world("2026-12-25T06:00:00Z");
    w.epic.findings = Array.from({ length: 60 }, (_, i) =>
      finding({ source: "epic", ref: `m${i}`, title: `Game ${i}`, priceCents: 5999, url: `https://store.epicgames.com/en-US/p/game-${i}` }),
    );
    for (let i = 0; i < 11; i++) {
      await w.pass();
      w.wait(HOUR);
    }
    expect(w.mail.to("channel").length).toBeLessThanOrEqual(10);
  });

  it("stores everything else when one listing is unusable", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.epic.findings = [finding({ source: "epic", title: "Broken", endsAt: new Date("soon") })];
    w.gamerpower.findings = [rulebound];
    const result = await w.pass();
    expect(result.ok).toBe(true);
    expect(result.report.notes.join()).toContain("Broken");
    expect((await getHome(store.db, w.now())).live.map((g) => g.title)).toEqual(["Rulebound"]);
    await w.pass("2026-12-25T10:15:00Z");
    expect(w.mail.to("owner")).toHaveLength(1);
    expect(w.mail.to("owner")[0].message.html).toContain("Broken");
  });

  it("tells the owner when several checks in a row fail", async () => {
    const w = world("2026-12-25T10:00:00Z");
    await store.db.insert(passes).values(
      [1, 2, 3].map((n) => ({ trigger: "test", startedAt: new Date(w.now().getTime() - n * HOUR), ok: false, error: `reason ${n}` })),
    );
    await w.pass();
    await w.pass("2026-12-25T10:15:00Z");
    expect(w.mail.to("owner")).toHaveLength(1);
    expect(w.mail.to("owner")[0].message.html).toContain("reason 1");
  });

  it("announces without a rating when Steam does not answer, but gives it an hour", async () => {
    const w = world("2026-12-25T16:05:00Z");
    w.steam.set("DEATHLOOP", new Error("store.steampowered.com answered 403"));
    w.epic.findings = [deathloopAtEpic("2026-12-25", "2026-12-26")];
    await w.pass();
    await w.pass("2026-12-25T16:35:00Z");
    expect(w.mail.to("channel")).toHaveLength(0);
    await w.pass("2026-12-25T17:10:00Z");
    expect(w.mail.to("channel")).toHaveLength(1);
  });
});

describe("what itch.io says itself", () => {
  const url = "https://dev.itch.io/rulebound";
  const listed = finding({ ref: "3700", store: "itch", title: "Rulebound", priceCents: 699, url, endsAt: at("2026-12-31T23:59:00Z") });
  const free: ShopRecord = { free: true, priceCents: 100, endsAt: at("2026-12-31T17:00:00Z") };
  const notFree: ShopRecord = { free: false, priceCents: null, endsAt: null };
  const live = async (now: Date) => (await getHome(store.db, now)).live;

  it("corrects the price and the end that others guessed, and still names who found it", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.gamerpower.findings = [listed];
    w.itch.set(url, free);
    await w.pass();
    const [game] = await live(w.now());
    expect(game).toMatchObject({ title: "Rulebound", priceCents: 100, endsAt: at("2026-12-31T17:00:00Z"), endsExact: true, official: true });
    expect(foundByGamerPower(game)).toBe(true);
  });

  it("shows no game that is not on sale there, and takes it off when the sale is stopped early", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.gamerpower.findings = [listed];
    w.itch.set(url, notFree);
    await w.pass();
    expect(await live(w.now())).toHaveLength(0);
    w.itch.set(url, free);
    await w.pass("2026-12-25T10:15:00Z");
    expect(await live(w.now())).toHaveLength(1);
    w.itch.set(url, notFree);
    await w.pass("2026-12-25T10:30:00Z");
    expect(await live(w.now())).toHaveLength(0);
  });

  it("keeps a game for as long as itch.io gives it away, whoever stops listing it", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.gamerpower.findings = [listed];
    w.itch.set(url, free);
    await w.pass();
    w.gamerpower.findings = [];
    for (const day of ["26", "27", "28", "29", "30"]) await w.pass(`2026-12-${day}T10:00:00Z`);
    expect(await live(w.now())).toHaveLength(1);
    await w.pass("2026-12-31T17:05:00Z");
    expect(await live(w.now())).toHaveLength(0);
  });

  it("believes the others while itch.io does not answer", async () => {
    const w = world("2026-12-25T10:00:00Z");
    w.gamerpower.findings = [listed];
    w.itch.set(url, new Error("dev.itch.io answered 503"));
    const { report } = await w.pass();
    expect(report.sources.at(-1)).toMatchObject({ id: "itch", ok: false, error: "dev.itch.io answered 503" });
    expect(await live(w.now())).toMatchObject([{ priceCents: 699, endsExact: false }]);
  });

  it("asks about every new game at once, and then about a few in each check", async () => {
    const w = world("2026-12-25T10:00:00Z");
    const { askItch } = w.deps;
    let asked: string[] = [];
    w.deps.askItch = (ctx, address) => (asked.push(address), askItch(ctx, address));
    w.gamerpower.findings = Array.from({ length: 10 }, (_, i) => finding({ store: "itch", title: `Small ${i}`, url: `https://dev${i}.itch.io/small` }));
    await w.pass();
    expect(asked).toHaveLength(10);
    const again = new Set<string>();
    for (const minute of ["15", "30", "45"]) {
      asked = [];
      await w.pass(`2026-12-25T10:${minute}:00Z`);
      expect(asked).toHaveLength(4);
      asked.forEach((address) => again.add(address));
    }
    expect(again.size).toBe(10);
  });
});

describe("source health", () => {
  it("calls a check clean only when every source answered", async () => {
    const w = world("2026-12-25T10:00:00Z");
    await w.pass();
    w.gog.down = "gog answered 503";
    w.wait(HOUR);
    await w.pass();
    expect((await getStatus(store.db, w.now())).passesToday).toEqual({ total: 2, clean: 1 });
  });

  it("keeps the last good answer while a source is failing", async () => {
    const w = world("2026-12-25T10:00:00Z");
    await w.pass();
    w.gog.down = "timeout";
    w.wait(HOUR);
    await w.pass();
    w.wait(DAY);
    await w.pass();
    const [gog] = await store.db.select().from(sourceHealth).where(eq(sourceHealth.source, "gog"));
    expect(gog.lastOkAt).toEqual(at("2026-12-25T10:00:00Z"));
    expect(gog.failingSince).toEqual(at("2026-12-25T11:00:00Z"));
  });
});
