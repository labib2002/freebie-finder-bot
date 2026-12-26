import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { OrderQuestion } from "../src/engine/orders.ts";
import { askOrder, countriesWithout, countryReader, egdataAnswer, egdataOffer, egdataRegions, orderFor, parseEgdata } from "../src/engine/sources/egdata.ts";
import { parseEpicPast } from "../src/engine/sources/epic-past.ts";
import { pagesOf, parsePhoneList } from "../src/engine/sources/epic-phones.ts";
import { epic, epicAnswer, offerOnPage, parseEpic } from "../src/engine/sources/epic.ts";
import { cleanGiveawayTitle, gamerpower, gamerpowerAnswer, parseGamerpower } from "../src/engine/sources/gamerpower.ts";
import { gog, gogGiveaway, parseGogGiveaway } from "../src/engine/sources/gog.ts";
import { getJson, getText } from "../src/engine/sources/http.ts";
import { resolveLink } from "../src/engine/sources/links.ts";
import { lootscraper, parsePhoneFeed } from "../src/engine/sources/lootscraper.ts";
import { parsePrimeArticle, prime, splitPrime } from "../src/engine/sources/prime.ts";
import { askShopPast, parseShopPast, pastOf } from "../src/engine/sources/shop-past.ts";
import { sources } from "../src/engine/sources/index.ts";
import { steamFacts, steamFactsFrom, steamTagNames } from "../src/engine/sources/steam-facts.ts";
import {
  freeRows,
  pacificTime,
  steam,
  steamDeadline,
  steamFinding,
  steamSearchAnswer,
  type SteamAppDetails,
} from "../src/engine/sources/steam.ts";
import type { FetchContext } from "../src/engine/types.ts";

const now = new Date("2026-12-25T20:00:00Z");
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const json = (name: string): unknown => JSON.parse(fixture(name));

type Route = { match: string; status?: number; body: string; headers?: Record<string, string> };

function fakeContext(routes: Route[]): FetchContext & { calls: string[] } {
  const calls: string[] = [];
  const fakeFetch = async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const route = routes.find((r) => url.includes(r.match));
    if (!route) return new Response("not found", { status: 404 });
    return new Response(route.body, { status: route.status ?? 200, headers: route.headers });
  };
  return { fetch: fakeFetch as typeof fetch, now, calls };
}

describe("http", () => {
  const schema = z.object({ sections: z.array(z.object({ sectionId: z.string() })) });

  it("names the host and the status when a site refuses", async () => {
    const ctx = fakeContext([{ match: "store.steampowered.com", status: 403, body: "denied" }]);
    await expect(getText(ctx, "https://store.steampowered.com/search/results/?query=secret")).rejects.toThrow(
      /^store\.steampowered\.com answered 403$/,
    );
  });

  it("says so when a page arrives instead of JSON", async () => {
    const ctx = fakeContext([{ match: "sections.gog.com", body: "<html><body>Just a moment</body></html>" }]);
    await expect(getJson(ctx, "https://sections.gog.com/v1/pages/2f?locale=en-US", schema)).rejects.toThrow(
      "sections.gog.com sent an unexpected answer (not JSON)",
    );
  });

  it("points at the field when the shape changed", async () => {
    const ctx = fakeContext([{ match: "sections.gog.com", body: JSON.stringify({ sections: "none" }) }]);
    await expect(getJson(ctx, "https://sections.gog.com/v1/pages/2f?locale=en-US", schema)).rejects.toThrow(
      "sections.gog.com sent an unexpected answer (sections: expected array)",
    );
  });

  it("never repeats the query string in an error", async () => {
    const ctx = fakeContext([{ match: "example.com", status: 403, body: "" }]);
    const error = await getText(ctx, "https://www.example.com/path?token=abc").catch((e: Error) => e);
    expect(String(error)).not.toContain("token");
  });

  it("retries once after a 503", async () => {
    let calls = 0;
    const ctx: FetchContext = {
      now,
      fetch: (async () => new Response("ok", { status: ++calls === 1 ? 503 : 200 })) as typeof fetch,
    };
    expect(await getText(ctx, "https://www.gamerpower.com/api/giveaways")).toBe("ok");
    expect(calls).toBe(2);
  });

  it("introduces itself with a general name, without this project's name or address", async () => {
    let agent: string | null = null;
    const ctx: FetchContext = {
      now,
      fetch: (async (_url: string, init?: RequestInit) => {
        agent = new Headers(init?.headers).get("user-agent");
        return new Response("ok");
      }) as typeof fetch,
    };
    await getText(ctx, "https://www.gamerpower.com/api/giveaways");
    expect(agent).toBe("Mozilla/5.0 (compatible; GiveawayReader/1.0)");
  });
});

describe("sources list", () => {
  it("has the shops first", () => {
    expect(sources.map((s) => s.id)).toEqual(["epic", "steam", "gog", "prime", "lootscraper", "gamerpower"]);
  });
});

describe("epic", () => {
  const result = parseEpic(epicAnswer.parse(json("epic.json")), now);

  it("reports DEATHLOOP with its exact end", () => {
    expect(result.findings).toHaveLength(1);
    const [deathloop] = result.findings;
    expect(deathloop).toMatchObject({
      title: "DEATHLOOP",
      ref: "deathloop",
      store: "epic",
      device: "pc",
      url: "https://store.epicgames.com/en-US/p/deathloop",
      endsExact: true,
      priceCents: null,
      blurb: null,
      official: true,
    });
    expect(deathloop.endsAt?.toISOString()).toBe("2026-12-26T16:00:00.000Z");
    expect(deathloop.imageUrl).toContain("EGS_DEATHLOOP_ArkaneStudios_S1_2560x1440");
  });

  it("lists the next mystery game as upcoming", () => {
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0]).toMatchObject({
      title: "Mystery game",
      mystery: true,
      url: "https://store.epicgames.com/en-US/free-games",
    });
    expect(result.upcoming[0].startsAt.toISOString()).toBe("2026-12-26T16:00:00.000Z");
    expect(result.upcoming[0].imageUrl).toContain("free-games-teaser-2560x1440_2560x1440-2a6ef856");
  });

  const deathloop = {
    productName: "DEATHLOOP",
    pages: [
      { _slug: "home", type: "productHome", offer: { namespace: "7dee3ddeac7d427eb35def472be64d9c", id: "b1f88c2f7d114879838a3e79d1d6f163" } },
      { _slug: "deluxe-edition", type: "offer", offer: { namespace: "7dee3ddeac7d427eb35def472be64d9c", id: "40a96ee1c902442085394b4e70a0ba22" } },
      { _slug: "news", offer: { namespace: "", id: "" } },
      { _slug: null, offer: null },
    ],
  };

  it("finds the number that can be ordered when Epic hides the game behind a stand-in", async () => {
    const feed = { match: "freeGamesPromotions", body: fixture("epic.json") };
    const ctx = fakeContext([feed, { match: "/content/products/deathloop", body: JSON.stringify(deathloop) }]);
    const { findings } = await epic.collect(ctx);
    expect(findings[0].offers).toEqual([{ namespace: "7dee3ddeac7d427eb35def472be64d9c", id: "b1f88c2f7d114879838a3e79d1d6f163", platform: "windows" }]);

    const without = await epic.collect(fakeContext([feed]));
    expect(without.findings.map((f) => [f.title, f.offers])).toEqual([["DEATHLOOP", undefined]]);
  });

  it("orders the edition that is named, and nothing when the page is about another game", () => {
    const id = (title: string, product: Parameters<typeof offerOnPage>[0] = deathloop) => offerOnPage(product, title)?.id;
    expect(id("DEATHLOOP Deluxe Edition")).toBe("40a96ee1c902442085394b4e70a0ba22");
    expect(id("Deathloop™")).toBe("b1f88c2f7d114879838a3e79d1d6f163");
    expect(id("DEATHLOOP 2")).toBeUndefined();
    expect(id("DEATHLOOP News")).toBeUndefined();
    expect(id("DEATH")).toBeUndefined();
    expect(id("DEATHLOOP", { productName: null, pages: null })).toBeUndefined();
  });

  it("takes the number of an ordinary listing from the list itself", () => {
    const answer = epicAnswer.parse(json("epic.json"));
    const shown = answer.data.Catalog.searchStore.elements.map((e) => ({ ...e, namespace: "abc123", seller: { name: "Bethesda" } }));
    const { findings } = parseEpic({ data: { Catalog: { searchStore: { elements: shown } } } }, now);
    expect(findings[0].offers).toEqual([{ namespace: "abc123", id: "b147a2be906141109b85a94b5a8d54e0", platform: "windows" }]);
  });

  it("throws when the catalog is missing", async () => {
    const ctx = fakeContext([{ match: "freeGamesPromotions", body: JSON.stringify({ data: { Catalog: null } }) }]);
    await expect(epic.collect(ctx)).rejects.toThrow(/store-site-backend-static\.ak\.epicgames\.com sent an unexpected answer \(data\.Catalog/);
  });
});

describe("egdata", () => {
  const phone = (id: string, tag: unknown, more: object = {}) => ({
    id,
    namespace: "92e8ff",
    title: "Calico",
    description: "Run a cat café.",
    seller: { name: "Whitethorn" },
    offerMappings: [{ pageSlug: `calico-${id}` }],
    tags: [{ id: "event" }, tag],
    keyImages: [{ type: "Thumbnail", url: "https://cdn1.epicgames.com/t.jpg" }, { type: "OfferImageWide", url: "https://cdn1.epicgames.com/w.jpg" }],
    price: { price: { originalPrice: 1199, discountPrice: 0 } },
    giveaway: { offerId: id, platform: "Mobile", startDate: "2026-12-24T16:00:00.000Z", endDate: "2026-12-31T16:00:00.000Z" },
    ...more,
  });
  const cut = (id: string, more: object = {}) => ({
    id,
    namespace: `ns${id}`,
    title: "The Seven Enchantments",
    description: "The Seven Enchantments",
    seller: { name: "Revolt Entertainment" },
    productSlug: "the-seven-enchantments/home",
    offerMappings: null,
    tags: [{ id: 9547, name: "Windows" }],
    price: {
      price: { originalPrice: 999, discountPrice: 0 },
      appliedRules: [{ startDate: "2026-12-22T16:00:00.000Z", endDate: "2026-12-29T16:00:00.000Z", discountSetting: { discountPercentage: 0 } }],
    },
    ...more,
  });
  const read = (phones: unknown[], cuts: unknown[]) => parseEgdata(egdataAnswer.parse({ data: phones, meta: {} }), egdataAnswer.parse({ data: cuts }), now);

  it("reads the real answers", () => {
    const [calico, ...rest] = parseEgdata(egdataAnswer.parse(json("egdata-mobile.json")), egdataAnswer.parse(json("egdata-search.json")), now);
    expect(calico).toMatchObject({
      title: "Calico",
      device: "mobile",
      platforms: ["android", "ios"],
      official: true,
      priceCents: 499,
      startsAt: new Date("2026-12-24T16:00:00Z"),
      endsAt: new Date("2026-12-31T16:00:00Z"),
      url: "https://store.epicgames.com/en-US/p/calico-android-83faf9",
    });
    expect(calico.offers?.slice(0, 2)).toEqual([
      { namespace: "92e8ff0ca9bb421c831dc0f6fc8ef54d", id: "15d53b9f937346e8b7234904b5bc67d1", platform: "android" },
      { namespace: "92e8ff0ca9bb421c831dc0f6fc8ef54d", id: "4a9e3a44a5f6484787e2a130af94d383", platform: "ios" },
    ]);
    expect(rest.map((game) => [game.title, game.official, game.endsAt?.toISOString()])).toEqual([
      ["DEATHLOOP", false, "2026-12-26T16:00:00.000Z"],
      ["Courier of the Dead", false, "2027-01-03T23:00:00.000Z"],
      ["Bunnyhop", false, "2026-12-31T22:00:00.000Z"],
      ["Wondering Heart", false, "2027-01-09T01:27:00.000Z"],
      ["Pinlody Midnight Gold", false, "2027-01-09T01:28:00.000Z"],
    ]);
  });

  const enchantments: OrderQuestion = {
    platform: "windows",
    slug: "the-seven-enchantments-374db8",
    title: "The Seven Enchantments",
    freeSince: new Date("2026-12-25T17:02:30Z"),
  };
  const number = { namespace: "432a422aed9c40b687d07679771eb7ca", id: "bda730ac634349aca51c1e4f74a26d28" };

  it("knows the order number behind a page, which is what a one-click link needs", async () => {
    const page = { match: "/v1/offer-by-slug/the-seven-enchantments-374db8", body: JSON.stringify({ data: { ...number }, meta: {} }) };
    const offer = { match: `/v1/offers/${number.id}?`, body: fixture("egdata-offer.json") };
    expect(await askOrder(fakeContext([page, offer]), enchantments)).toEqual({ ...number, platform: "windows" });
    expect(await askOrder(fakeContext([]), enchantments)).toBeNull();
    await expect(askOrder(fakeContext([{ ...page, status: 401 }]), enchantments)).rejects.toThrow("api.egdata.app answered 401");
  });

  it("refuses a number that could cost money", () => {
    const { data } = egdataOffer.parse(json("egdata-offer.json"));
    const price = (discountPrice: number, updatedAt: string) => ({ ...data, price: { price: { originalPrice: 999, discountPrice }, updatedAt } });
    const order = { ...number, platform: "windows" };
    expect(orderFor(data, enchantments)).toEqual(order);
    expect(orderFor(price(999, "2026-12-25T17:00:00Z"), enchantments)).toEqual(order);
    expect(orderFor(price(0, "2026-12-25T18:00:00Z"), enchantments)).toEqual(order);
    expect(orderFor(price(999, "2026-12-25T18:00:00Z"), enchantments)).toBeNull();
    expect(orderFor(data, { ...enchantments, title: "The Seven Enchantments Deluxe Edition" })).toBeNull();
    expect(orderFor(data, { ...enchantments, platform: "android" })).toBeNull();
    expect(orderFor({ ...data, isCodeRedemptionOnly: true }, enchantments)).toBeNull();
    expect(orderFor({ ...data, namespace: "d5241c76f178492ea1540fce45616757" }, enchantments)).toBeNull();
  });

  it("tells the phone editions apart", () => {
    const [android, ios] = egdataAnswer.parse(json("egdata-mobile.json")).data.map((entry) => egdataOffer.parse({ data: entry }).data);
    const calico = { title: "Calico", freeSince: new Date("2026-12-24T16:00:00Z") };
    expect(orderFor(android, { ...calico, slug: "calico-android-83faf9", platform: "android" })?.id).toBe("15d53b9f937346e8b7234904b5bc67d1");
    expect(orderFor(ios, { ...calico, slug: "calico-ios-868e00", platform: "ios" })?.id).toBe("4a9e3a44a5f6484787e2a130af94d383");
    expect(orderFor(ios, { ...calico, slug: "calico-ios-868e00", platform: "android" })).toBeNull();
    expect(orderFor(android, { ...calico, slug: "calico-android-83faf9", platform: "windows" })).toBeNull();
  });

  it("makes one phone game out of the Android and the iPhone edition", () => {
    const [calico, ...rest] = read([phone("aaa", { id: "39071" }), phone("bbb", { name: "iOS", id: "x" }, { title: "Calico for iOS" })], []);
    expect(rest).toEqual([]);
    expect(calico).toMatchObject({
      title: "Calico",
      store: "epic",
      device: "mobile",
      platforms: ["android", "ios"],
      official: true,
      priceCents: 1199,
      url: "https://store.epicgames.com/en-US/p/calico-aaa",
      imageUrl: "https://cdn1.epicgames.com/w.jpg",
      offers: [
        { namespace: "92e8ff", id: "aaa", platform: "android" },
        { namespace: "92e8ff", id: "bbb", platform: "ios" },
      ],
    });
    expect(calico.endsAt?.toISOString()).toBe("2026-12-31T16:00:00.000Z");
  });

  it("finds the games developers give away themselves", () => {
    const [game] = read([], [cut("1")]);
    expect(game).toMatchObject({ title: "The Seven Enchantments", device: "pc", platforms: ["windows"], official: false, priceCents: 999, blurb: null });
    expect(game.url).toBe("https://store.epicgames.com/en-US/p/the-seven-enchantments");
    expect(game.offers).toEqual([{ namespace: "ns1", id: "1", platform: "windows" }]);
    expect(game.endsAt?.toISOString()).toBe("2026-12-29T16:00:00.000Z");
  });

  it("leaves out what nobody can order, what is not free now, and what it cannot place", () => {
    const rule = (from: string, to: string | null, discountPercentage: number) => ({
      price: { price: { originalPrice: 999, discountPrice: 0 }, appliedRules: [{ startDate: from, endDate: to, discountSetting: { discountPercentage } }] },
    });
    const odd = [
      cut("2", { isCodeRedemptionOnly: true }),
      cut("3", { prePurchase: true }),
      cut("4", { seller: { name: "Epic Dev Test Account" } }),
      cut("5", rule("2026-12-22T16:00:00Z", null, 0)),
      cut("6", rule("2026-12-20T16:00:00Z", "2026-12-24T16:00:00Z", 0)),
      cut("7", rule("2026-12-27T16:00:00Z", "2026-12-29T16:00:00Z", 0)),
      cut("8", { price: { price: { originalPrice: 0, discountPrice: 0 } } }),
      { nonsense: true },
    ];
    expect(read([phone("ccc", { id: "9547" })], odd)).toEqual([]);
    expect(read([], [])).toEqual([]);
    expect(() => read([{ nonsense: true }], [])).toThrow("api.egdata.app sent an unexpected answer (offers not recognised)");
  });
});

describe("where Epic sells a game", () => {
  const courier = "3e31f8e773434720b77f71b084910cc3";
  const regions = { match: "/v1/regions", body: fixture("egdata-regions.json") };
  const prices = { match: `/v1/offers/${courier}/regional-price`, body: fixture("egdata-regional-price.json") };

  it("names the countries that cannot have it, and reads the regions only once", async () => {
    const ctx = fakeContext([regions, prices]);
    const ask = countryReader();
    expect(await ask(ctx, courier)).toEqual(["ID", "KR", "RU", "SA", "TW"]);
    expect(await ask(ctx, "never-heard-of")).toBeNull();
    expect(ctx.calls.filter((url) => url.includes("/v1/regions"))).toHaveLength(1);
  });

  it("does not call a game closed while its prices are still being read", () => {
    const { data } = egdataRegions.parse(json("egdata-regions.json"));
    const priced = (names: string[]) => Object.fromEntries(names.map((name) => [name, {}]));
    const all = Object.keys(data);
    expect(countriesWithout(data, priced(all))).toEqual([]);
    expect(countriesWithout(data, priced(all.filter((name) => name !== "SA")))).toEqual(["SA"]);
    expect(countriesWithout(data, priced(all.slice(0, 5)))).toBeNull();
    expect(countriesWithout(data, {})).toBeNull();
  });

  it("fails loudly when the answer is not the one we know", async () => {
    await expect(countryReader()(fakeContext([{ ...regions, status: 401 }]), courier)).rejects.toThrow("api.egdata.app answered 401");
    await expect(countryReader()(fakeContext([{ ...regions, body: '{"data":{}}' }]), courier)).rejects.toThrow("no regions");
  });
});

describe("past giveaways", () => {
  it("knows each earlier span once, newest first, and forgets the mystery names", () => {
    const row = (title: string, from: string, to: string) => ({ title, startDate: `${from}T15:00:00.000Z`, endDate: `${to}T15:00:00.000Z` });
    const past = parseEpicPast({
      games: [
        row("Deathloop", "2025-06-05", "2025-06-12"),
        row("DEATHLOOP™", "2026-12-25", "2026-12-26"),
        row("DEATHLOOP", "2025-06-05", "2025-06-12"),
        row("Mystery Game 4", "2025-12-20", "2025-12-21"),
      ],
    });
    expect([...past]).toEqual([
      ["deathloop", [{ from: "2026-12-25", to: "2026-12-26" }, { from: "2025-06-05", to: "2025-06-12" }]],
    ]);
  });

  it("joins spans that touch, because the end was only moved", () => {
    const row = (from: string, to: string) => ({ title: "FlatOut", from, to });
    expect([...pastOf([row("2024-03-10", "2024-03-12"), row("2024-03-01", "2024-03-08"), row("2024-03-08", "2024-03-09"), row("2024-03-02", "2024-03-03")])]).toEqual([
      ["flatout", [{ from: "2024-03-10", to: "2024-03-12" }, { from: "2024-03-01", to: "2024-03-09" }]],
    ]);
    expect(pastOf([{ title: "™", from: "2024-03-01", to: "2024-03-02" }]).size).toBe(0);
  });

  it("reads LootScraper's page for a shop, without the entry whose end was never noticed", async () => {
    const page = fixture("lootscraper-gog-all.html");
    expect(page).toContain("STASIS");
    const past = await askShopPast(fakeContext([{ match: "/lootscraper_gog_game_all.html", body: page }]), "gog");
    expect(past.get("state-of-mind")).toEqual([{ from: "2026-09-07", to: "2026-09-10" }]);
    expect(past.has("stasis")).toBe(false);
    expect(past.size).toBeGreaterThan(100);
    expect(() => parseShopPast(page.slice(0, 2000))).toThrow("feed.eikowagenknecht.com sent an unexpected answer (only 6 past giveaways)");
  });

  it("puts both phone editions into one record", async () => {
    const page = (title: string, from: string) =>
      Array.from({ length: 50 }, (_, i) => [i ? `Other ${i}` : title, i ? "2025-03-01" : from])
        .map(([name, day]) => `<h2 class="x">\n<span class="font-bold">${name}</span>\n<span class="text-sm">Valid from ${day} to 2025-04-01</span>\n</h2>`)
        .join("");
    const ctx = fakeContext([
      { match: "epic_game_android_all", body: page("Tom &amp; Jerry&#x27;s Day (Android)", "2025-03-05") },
      { match: "epic_game_ios_all", body: page("Tom &amp; Jerry&#x27;s Day (iOS)", "2025-03-03") },
    ]);
    expect((await askShopPast(ctx, "epic-phones")).get("tom-and-jerrys-day")).toEqual([{ from: "2025-03-03", to: "2025-04-01" }]);
  });
});

describe("lootscraper", () => {
  const android = fixture("lootscraper-android.xml");
  const ios = fixture("lootscraper-ios.xml");
  const read = async (time: string) => {
    const ctx = fakeContext([
      { match: "_android.xml", body: android },
      { match: "_ios.xml", body: ios },
    ]);
    return (await lootscraper.collect({ ...ctx, now: new Date(time) })).findings;
  };

  it("makes one game with a direct page for each phone and the exact end", async () => {
    const found = await read("2026-12-25T20:00:00Z");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      title: "Calico",
      store: "epic",
      device: "mobile",
      platforms: ["android", "ios"],
      official: true,
      url: "https://store.epicgames.com/en-US/p/calico-android-83faf9",
      startsAt: new Date("2026-12-24T16:05:00Z"),
      endsAt: new Date("2026-12-31T16:00:00Z"),
      endsExact: true,
      imageUrl: "https://cdn1.epicgames.com/spt-assets/43285119b51e47008dd3e8cfa0f6b3e7/calico-ub8o9.jpg",
      pages: [
        { platform: "android", slug: "calico-android-83faf9" },
        { platform: "ios", slug: "calico-ios-868e00" },
      ],
    });
  });

  it("drops a game at its end, and one without an end after a week", async () => {
    expect((await read("2026-12-18T20:00:00Z")).map(({ title, endsAt, endsExact }) => ({ title, endsAt, endsExact }))).toEqual([
      { title: "The Dark Meadow", endsAt: null, endsExact: false },
    ]);
    expect(await read("2026-12-31T16:00:00Z")).toEqual([]);
  });

  it("complains about anything it cannot read, and accepts a feed without games", () => {
    expect(() => parsePhoneFeed("<html></html>", "android", now)).toThrow("feed.eikowagenknecht.com sent an unexpected answer (not a feed)");
    expect(() => parsePhoneFeed(android.replaceAll("<title>Epic Games (Game,", "<title>Epic ("), "android", now)).toThrow("entries not recognised");
    expect(parsePhoneFeed(android.replace(/<entry>[^]*<\/entry>/, ""), "android", now)).toEqual([]);
  });
});

describe("the pages of phone games", () => {
  const row = (gameTitle: string, platform: string, mappingSlug: string, freeDate: string) => ({ gameTitle, platform, mappingSlug, freeDate });
  const list = parsePhoneList([
    row("Agent A: A puzzle in disguise", "android", "agent-a-android-897342", "2026-10-09"),
    row("Agent A: A puzzle in disguise", "ios", "agent-a-ios-d7a459", "2026-10-09"),
    row("Calico", "", "calico", "2026-05-28"),
    row("Calico", "android", "calico-android-000000", "2026-01-02"),
    row("CALICO™", "android", "calico-android-83faf9", "2026-12-25"),
    row("Calico", "ios", "calico-ios-868e00", "2026-12-25"),
    row("Odd One", "android", "../purchase?offers=1", "2026-12-25"),
  ]);

  it("finds one page for each phone, the newest one, and never the page for computers", () => {
    expect(pagesOf(list, "calico", "2026-12-23")).toEqual([
      { platform: "android", slug: "calico-android-83faf9" },
      { platform: "ios", slug: "calico-ios-868e00" },
    ]);
    expect(pagesOf(list, "horn", "2026-12-23")).toEqual([]);
    expect(pagesOf(list, "odd-one", "2026-12-23")).toEqual([]);
  });

  it("accepts a shorter or longer title only for a game that was listed since", () => {
    expect(pagesOf(list, "agent-a", "2026-10-07").map((page) => page.slug)).toEqual(["agent-a-android-897342", "agent-a-ios-d7a459"]);
    expect(pagesOf(list, "agent-a", "2026-12-23")).toEqual([]);
    expect(pagesOf(list, "calico-deluxe", "2026-12-23")).toHaveLength(2);
  });
});

describe("steam", () => {
  const specials = steamSearchAnswer.parse(json("steam-specials.json"));
  const promotionPage = fixture("steam-app-promotion.html");
  const trainFullyDiscounted = specials.results_html
    .replace('data-price-final="599" data-bundlediscount="0" data-discount="80"', 'data-price-final="0" data-bundlediscount="0" data-discount="100"')
    .replace('<div class="search_price_discount_combined responsive_secondrow" data-price-final="599">', '<div class="search_price_discount_combined responsive_secondrow" data-price-final="0">');

  it("does not report Train Simulator Classic at 80% off", () => {
    const rows = freeRows(specials);
    expect(rows.map((r) => r.appId)).not.toContain(24010);
    expect(rows.map((r) => r.appId)).toEqual([5557680, 222621, 4680240]);
  });

  it("reports a fully discounted game row", () => {
    const edited = { ...specials, results_html: trainFullyDiscounted };
    const row = freeRows(edited).find((r) => r.appId === 24010);
    expect(row).toMatchObject({ title: "Train Simulator Classic", originalCents: 2999, rating: { percent: 73, count: 10845 } });

    const details: SteamAppDetails = {
      "24010": {
        success: true,
        data: { type: "game", name: "Train Simulator Classic", short_description: "Drive &quot;trains&quot;.", header_image: "https://example.com/header.jpg" },
      },
    };
    const finding = steamFinding(row!, details, promotionPage, now);
    expect(finding).toMatchObject({
      ref: "24010",
      store: "steam",
      steamAppId: 24010,
      url: "https://store.steampowered.com/app/24010/",
      priceCents: 2999,
      blurb: 'Drive "trains".',
      imageUrl: "https://example.com/header.jpg",
      endsExact: false,
    });
    expect(finding?.endsAt?.toISOString()).toBe("2027-01-04T18:00:00.000Z");
  });

  it("skips rows that are not games", () => {
    const [row] = freeRows(specials);
    const details: SteamAppDetails = { [row.appId]: { success: true, data: { type: "dlc", name: row.title } } };
    expect(steamFinding(row, details, promotionPage, now)).toBeNull();
  });

  it("reads the exact free to keep deadline in Pacific time", () => {
    const page = "<p>Free to keep when you get it before Jan 4 @ 10:00am. Some limitations apply.</p>";
    expect(steamDeadline(page, now)).toEqual({ endsAt: new Date("2027-01-04T18:00:00Z"), endsExact: true });
    const summer = steamDeadline("Free to keep when you get it before Jul 4 @ 10:00am", now);
    expect(summer.endsAt?.toISOString()).toBe("2027-07-04T17:00:00.000Z");
    const evening = steamDeadline("Free to keep when you get it before Dec 26 @ 5:30pm", now);
    expect(evening.endsAt?.toISOString()).toBe("2026-12-27T01:30:00.000Z");
  });

  it("never moves a deadline that has just passed into next year", () => {
    const ends = (text: string, read: string) => steamDeadline(text, new Date(read)).endsAt?.toISOString();
    expect(ends("Free to keep when you get it before Dec 26 @ 10:00am", "2026-12-26T18:05:00Z")).toBe("2026-12-26T18:00:00.000Z");
    expect(ends("Offer ends December 26", "2026-12-27T02:00:00Z")).toBe("2026-12-26T18:00:00.000Z");
    expect(ends("Free to keep when you get it before Dec 31 @ 10:00am", "2027-01-02T08:00:00Z")).toBe("2026-12-31T18:00:00.000Z");
  });

  it("converts Pacific time across daylight saving", () => {
    expect(pacificTime(2027, 2, 13, 10, 0).toISOString()).toBe("2027-03-13T18:00:00.000Z");
    expect(pacificTime(2027, 2, 15, 10, 0).toISOString()).toBe("2027-03-15T17:00:00.000Z");
    expect(pacificTime(2027, 10, 8, 10, 0).toISOString()).toBe("2027-11-08T18:00:00.000Z");
  });

  it("has no deadline when the page names none", () => {
    expect(steamDeadline("<p>Buy now</p>", now)).toEqual({ endsAt: null, endsExact: false });
  });

  it("collects only games and reads their page", async () => {
    const edited = JSON.stringify({ ...specials, results_html: trainFullyDiscounted });
    const ctx = fakeContext([
      { match: "search/results", body: edited },
      { match: "appdetails?appids=24010", body: JSON.stringify({ "24010": { success: true, data: { type: "game", name: "Train Simulator Classic" } } }) },
      { match: "appdetails", body: JSON.stringify({ "0": { success: true, data: { type: "dlc", name: "Pack" } } }) },
      { match: "/app/24010/", body: promotionPage },
    ]);
    const result = await steam.collect(ctx);
    expect(result.findings.map((f) => f.title)).toEqual(["Train Simulator Classic"]);
    expect(ctx.calls.filter((url) => url.includes("/app/"))).toHaveLength(1);
  });

  it("throws when the search answer changed", async () => {
    const ctx = fakeContext([{ match: "search/results", body: JSON.stringify({ success: 1, results: [] }) }]);
    await expect(steam.collect(ctx)).rejects.toThrow("store.steampowered.com sent an unexpected answer (results_html: expected string)");
  });
});

describe("steam facts", () => {
  it("reads genre, developer and release day from the page of the game", async () => {
    const page = (data: object) => JSON.stringify({ "1252330": { success: true, data: { type: "game", name: "DEATHLOOP", ...data } } });
    const ask = (data: object) =>
      steamFacts(fakeContext([{ match: "/search/results/", body: fixture("steam-search-deathloop.json") }, { match: "/api/appdetails", body: page(data) }]), "DEATHLOOP");
    const full = await ask({
      short_description: "Break the <b>loop</b>.",
      genres: [{ id: "1", description: "Action" }, { id: "37", description: "Free To Play" }],
      developers: ["Arkane Studios", "Someone"],
      release_date: { coming_soon: false, date: "Sep 13, 2021" },
    });
    expect(full).toMatchObject({ blurb: "Break the loop.", genres: ["Action"], developer: "Arkane Studios, Someone", released: "Sep 13, 2021" });
    expect(await ask({ release_date: { coming_soon: true, date: "2027" } })).toMatchObject({ genres: [], developer: null, released: null });
  });

  it("prefers what players call a game over its official genres, and asks for the names once", async () => {
    const page = JSON.stringify({ "1252330": { success: true, data: { type: "game", name: "DEATHLOOP", genres: [{ id: "1", description: "Action" }] } } });
    const names = [
      { tagid: 1663, name: "FPS" },
      { tagid: 19, name: "Action" },
      { tagid: 1687, name: "Stealth" },
      { tagid: 3839, name: "First-Person" },
      { tagid: 4182, name: "Singleplayer" },
    ];
    const search = { match: "/search/results/", body: fixture("steam-search-deathloop.json") };
    const ctx = fakeContext([search, { match: "/api/appdetails", body: page }, { match: "/tagdata/", body: JSON.stringify(names) }]);
    const tagNames = steamTagNames(ctx);
    expect(await steamFacts(ctx, "DEATHLOOP", {}, tagNames)).toMatchObject({ genres: ["FPS", "Action", "Stealth"] });
    await steamFacts(ctx, "DEATHLOOP", {}, tagNames);
    expect(ctx.calls.filter((url) => url.includes("/tagdata/"))).toHaveLength(1);

    const without = fakeContext([search, { match: "/api/appdetails", body: page }]);
    expect(await steamFacts(without, "DEATHLOOP", {}, steamTagNames(without))).toMatchObject({ genres: ["Action"] });
  });

  it("finds DEATHLOOP with its price before discount and rating", () => {
    const facts = steamFactsFrom(steamSearchAnswer.parse(json("steam-search-deathloop.json")), "Deathloop");
    expect(facts).toMatchObject({ appId: 1252330, title: "DEATHLOOP", priceCents: 5999, rating: { percent: 76, count: 12278 } });
    expect(facts?.imageUrl).toContain("/apps/1252330/");
  });

  it("prefers the matching app id over a same named game", () => {
    const answer = steamSearchAnswer.parse(json("steam-search-calico.json"));
    expect(steamFactsFrom(answer, "Calico", { appId: 1112890 })).toMatchObject({ appId: 1112890, priceCents: 1199 });
    expect(steamFactsFrom(answer, "Calico", { appId: 3669850, priceCents: 1199 })).toMatchObject({ appId: 3669850, priceCents: 99 });
  });

  it("uses the price to tell games with the same name apart, and does not guess", () => {
    const answer = steamSearchAnswer.parse(json("steam-search-calico.json"));
    expect(steamFactsFrom(answer, "Calico", { priceCents: 1199 })).toMatchObject({ appId: 1112890 });
    expect(steamFactsFrom(answer, "Calico", { priceCents: 1999 })).toBeNull();
    expect(steamFactsFrom(answer, "Calico", { priceCents: 499, phone: true })).toMatchObject({ appId: 1112890 });
    expect(steamFactsFrom(answer, "Calico", { priceCents: 499 })).toBeNull();
    expect(steamFactsFrom(answer, "Calico")).toBeNull();
  });

  it("knows a game that Steam lists under the name of its series, when the price agrees", () => {
    const answer = steamSearchAnswer.parse(json("steam-search-memoria.json"));
    const facts = steamFactsFrom(answer, "Memoria", { priceCents: 1999 });
    expect(facts).toMatchObject({ appId: 243200, title: "The Dark Eye: Memoria", priceCents: 1999 });
    expect(steamFactsFrom(answer, "Memoria", { priceCents: 999 })).toBeNull();
    expect(steamFactsFrom(answer, "Memoria")).toBeNull();
  });

  it("returns null when no row matches the title", () => {
    expect(steamFactsFrom(steamSearchAnswer.parse(json("steam-search-calico.json")), "Calico Quest")).toBeNull();
  });
});

describe("gog", () => {
  it("reports Memoria with its exact end and price", () => {
    const finding = parseGogGiveaway(gogGiveaway.parse(json("gog-giveaway.json")), now);
    expect(finding).toMatchObject({
      title: "Memoria",
      ref: "memoria",
      store: "gog",
      url: "https://www.gog.com/en/#giveaway",
      priceCents: 1999,
      endsExact: true,
      platforms: ["windows", "mac"],
    });
    expect(finding?.endsAt?.toISOString()).toBe("2026-12-28T14:00:59.000Z");
  });

  it("has no giveaway once the end date passed", () => {
    expect(parseGogGiveaway(gogGiveaway.parse(json("gog-giveaway.json")), new Date("2026-12-29T00:00:00Z"))).toBeNull();
  });

  it("follows the giveaway section", async () => {
    const ctx = fakeContext([
      { match: "sections/5fc1d634-cb15-4288-a390-3d4da7d981b6", body: fixture("gog-giveaway.json") },
      { match: "pages/2f?", body: fixture("gog-sections.json") },
    ]);
    const result = await gog.collect(ctx);
    expect(result.findings.map((f) => f.title)).toEqual(["Memoria"]);
  });

  it("is empty when there is no giveaway section", async () => {
    const ctx = fakeContext([{ match: "pages/2f?", body: JSON.stringify({ sections: [] }) }]);
    expect(await gog.collect(ctx)).toEqual({ findings: [], upcoming: [] });
  });
});

describe("prime", () => {
  const december = parsePrimeArticle(fixture("prime-december.html"), 2026, 11);
  const november = parsePrimeArticle(fixture("prime-november.html"), 2026, 10);

  it("reads the December list", () => {
    expect(december.map((i) => i.title)).toEqual([
      "Bloodshed",
      "Warhammer 40,000: Space Marine \u2013 Master Crafted Edition",
      "ABRISS - Build to Destroy",
      "The Coma 2B: Catacomb",
      "Unrailed!",
      "Construction Simulator 3",
    ]);
    expect(december[0]).toEqual({ title: "Bloodshed", startsAt: new Date("2026-12-03T17:00:00Z"), via: "Epic Games" });
    expect(december[5].via).toBe("GOG");
  });

  it("splits started games from upcoming ones and drops old ones", () => {
    const result = splitPrime([...december, ...november], now);
    expect(result.findings.map((f) => f.title)).toEqual([
      "Bloodshed",
      "Warhammer 40,000: Space Marine \u2013 Master Crafted Edition",
      "ABRISS - Build to Destroy",
      "The Coma 2B: Catacomb",
      "Unrailed!",
      "Arcadia Fallen",
    ]);
    expect(result.findings.find((f) => f.title === "Arcadia Fallen")?.via).toBe("Amazon Games");
    expect(result.findings.every((f) => f.endsAt === null && f.store === "prime" && f.url === "https://luna.amazon.com/claims/home")).toBe(true);
    expect(result.upcoming.map((u) => [u.title, u.startsAt.toISOString()])).toEqual([
      ["Construction Simulator 3", "2026-12-29T17:00:00.000Z"],
    ]);
  });

  it("reads last month while this month's article is not out yet, and complains when it stays missing", async () => {
    const ctx = fakeContext([
      { match: "luna-december-2026", status: 404, body: "" },
      { match: "luna-november-2026", body: fixture("prime-november.html") },
    ]);
    const early = await prime.collect({ ...ctx, now: new Date("2026-12-02T12:00:00Z") });
    expect(early.findings.map((f) => f.title)).toContain("Arcadia Fallen");
    await expect(prime.collect(ctx)).rejects.toThrow("amazongamestudios.com has no list of Prime games for this month");
  });

  it("throws when neither article has a list", async () => {
    const ctx = fakeContext([]);
    await expect(prime.collect(ctx)).rejects.toThrow(/no list of Prime games/);
  });

  it("throws when the article no longer has the list", () => {
    expect(() => parsePrimeArticle("<html><p>Hello</p></html>", 2026, 11)).toThrow(
      "amazongamestudios.com sent an unexpected answer (PC titles list not found)",
    );
  });
});

describe("gamerpower", () => {
  const answer = gamerpowerAnswer.parse(json("gamerpower.json"));
  const findings = parseGamerpower(answer, now);
  const byTitle = (title: string) => findings.find((f) => f.title === title);

  it("cleans titles", () => {
    expect(cleanGiveawayTitle("Dwarven Realms (Steam) Key Giveaway")).toEqual({ title: "Dwarven Realms", tag: "Steam" });
    expect(cleanGiveawayTitle("DEATHLOOP (Epic Games) Giveaway")).toEqual({ title: "DEATHLOOP", tag: "Epic Games" });
    expect(cleanGiveawayTitle("Scallywags Playtest Steam Key Giveaway").title).toBe("Scallywags Playtest");
    expect(byTitle("Dwarven Realms")).toMatchObject({ store: "other", via: "Steam", priceCents: 999, endsAt: null });
  });

  it("keeps games only and drops playtests, betas, demos and alphas", () => {
    expect(findings.every((f) => !/\b(playtest|beta|demo|alpha)\b/i.test(f.title))).toBe(true);
    expect(byTitle("Epic Extras")).toBeUndefined();
    const sneaky = [
      { ...answer[0], id: 1, title: "Chop Shop Playtest (Steam) Key Giveaway" },
      { ...answer[0], id: 2, title: "Alphabet Soup (Steam) Giveaway" },
    ];
    expect(parseGamerpower(sneaky, now).map((f) => f.title)).toEqual(["Alphabet Soup"]);
  });

  it("works out store and device", () => {
    expect(byTitle("Exit Limbo: Opening")).toMatchObject({ store: "indiegala", device: "pc" });
    expect(byTitle("GigaBash")).toMatchObject({ store: "stove", device: "pc" });
    expect(byTitle("Sharknado VR")).toMatchObject({ store: "other", platforms: ["vr"] });
    expect(byTitle("Calico")).toMatchObject({ store: "epic", device: "mobile", platforms: ["android", "ios"] });
    expect(byTitle("Hotdog Killer")).toMatchObject({ store: "itch", device: "pc" });
  });

  it("treats the end date as a day and the published date as the start", () => {
    const deathloop = byTitle("DEATHLOOP");
    expect(deathloop).toMatchObject({ endsExact: false, official: false, ref: "3183", url: "https://www.gamerpower.com/open/deathloop-epic-games-giveaway" });
    expect(deathloop?.endsAt?.toISOString()).toBe("2026-12-26T23:59:00.000Z");
    expect(deathloop?.startsAt?.toISOString()).toBe("2026-12-25T11:01:00.000Z");
  });

  it("throws when the answer is suspiciously short", async () => {
    const ctx = fakeContext([{ match: "gamerpower.com", body: JSON.stringify(answer.slice(0, 3)) }]);
    await expect(gamerpower.collect(ctx)).rejects.toThrow(/only 3 giveaways/);
  });
});

describe("links", () => {
  it("follows GamerPower redirects and removes tracking", async () => {
    const ctx = fakeContext([
      { match: "gamerpower.com/open/deathloop", status: 301, body: "", headers: { location: "https://www.gamerpower.com/go/deathloop" } },
      {
        match: "gamerpower.com/go/deathloop",
        status: 302,
        body: "",
        headers: { location: "https://store.epicgames.com/en-US/p/deathloop?epic_affiliate=gp&utm_source=gp&lang=en" },
      },
    ]);
    expect(await resolveLink(ctx, "https://www.gamerpower.com/open/deathloop-epic-games-giveaway")).toBe(
      "https://store.epicgames.com/en-US/p/deathloop?lang=en",
    );
  });

  it("is null when the link does not leave GamerPower", async () => {
    const ctx = fakeContext([{ match: "gamerpower.com", status: 200, body: "page" }]);
    expect(await resolveLink(ctx, "https://www.gamerpower.com/open/x")).toBeNull();
  });
});
