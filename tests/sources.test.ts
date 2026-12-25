import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { epic, epicAnswer, parseEpic } from "../src/engine/sources/epic.ts";
import { cleanGiveawayTitle, gamerpower, gamerpowerAnswer, parseGamerpower } from "../src/engine/sources/gamerpower.ts";
import { gog, gogGiveaway, parseGogGiveaway } from "../src/engine/sources/gog.ts";
import { getJson, getText } from "../src/engine/sources/http.ts";
import { resolveLink } from "../src/engine/sources/links.ts";
import { parsePrimeArticle, prime, splitPrime } from "../src/engine/sources/prime.ts";
import { sources } from "../src/engine/sources/index.ts";
import { steamFactsFrom } from "../src/engine/sources/steam-facts.ts";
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
    expect(sources.map((s) => s.id)).toEqual(["epic", "steam", "gog", "prime", "gamerpower"]);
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

  it("throws when the catalog is missing", async () => {
    const ctx = fakeContext([{ match: "freeGamesPromotions", body: JSON.stringify({ data: { Catalog: null } }) }]);
    await expect(epic.collect(ctx)).rejects.toThrow(/store-site-backend-static\.ak\.epicgames\.com sent an unexpected answer \(data\.Catalog/);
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
