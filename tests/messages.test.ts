import { describe, expect, it } from "vitest";
import { config } from "../src/config.ts";
import type { Giveaway } from "../src/db/schema.ts";
import type { EpicOffer, EpicPage, Upcoming } from "../src/engine/types.ts";
import { toMarkdown } from "../src/outlets/discord.ts";
import { announcement, ended, epicNow, freeNow, ownerNotice, roundup } from "../src/outlets/messages.ts";
import { at } from "./helpers.ts";

const now = at("2026-12-25T20:00:00Z");

function giveaway(overrides: Partial<Giveaway> = {}): Giveaway {
  return {
    id: 1,
    slug: "deathloop-epic-2026-12",
    store: "epic",
    device: "pc",
    title: "DEATHLOOP",
    titleKey: "deathloop",
    platforms: ["windows"],
    url: "https://store.epicgames.com/p/deathloop",
    offers: null,
    pages: null,
    official: true,
    sources: ["epic"],
    via: null,
    priceCents: 5999,
    priceOfficial: true,
    imageUrl: "https://cdn1.epicgames.com/offer/deathloop.jpg",
    blurb: null,
    genres: null,
    developer: null,
    released: null,
    startsAt: at("2026-12-18T16:00:00Z"),
    endsAt: at("2026-12-26T16:00:00Z"),
    endsExact: true,
    steamAppId: 1252330,
    ratingPercent: 76,
    ratingCount: 12278,
    ratedAt: null,
    tier: "big",
    firstSeenAt: at("2026-12-18T16:05:00Z"),
    lastSeenAt: now,
    endedAt: null,
    freeBeforeAt: null,
    earlier: null,
    announcedAt: null,
    ...overrides,
  };
}

function upcoming(overrides: Partial<Upcoming> = {}): Upcoming {
  return {
    source: "epic",
    title: "Mystery game",
    mystery: true,
    store: "epic",
    device: "pc",
    startsAt: at("2026-12-26T16:00:00Z"),
    endsAt: null,
    imageUrl: null,
    url: "https://store.epicgames.com/free-games",
    ...overrides,
  };
}

const windows: EpicOffer = { namespace: "7dee3d", id: "b1f88c", platform: "windows" };
const android: EpicOffer = { namespace: "92e8ff", id: "aaa111", platform: "android" };
const ios: EpicOffer = { namespace: "92e8ff", id: "bbb222", platform: "ios" };
const order = (...offers: EpicOffer[]) =>
  `https://store.epicgames.com/purchase?${offers.map((o) => `offers=1-${o.namespace}-${o.id}`).join("&")}`;
const PAGES: EpicPage[] = [
  { platform: "android", slug: "calico-android-83faf9" },
  { platform: "ios", slug: "calico-ios-868e00" },
];
const epicPage = (slug: string) => `https://store.epicgames.com/en-US/p/${slug}`;
const calico = (offers: EpicOffer[] | null = [android, ios]) =>
  giveaway({ id: 2, slug: "calico-epic-mobile", title: "Calico", titleKey: "calico", device: "mobile", platforms: ["android", "ios"], url: "https://store.epicgames.com/p/calico", offers });

function balanced(html: string): boolean {
  const open: string[] = [];
  for (const [, close, name] of html.matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
    if (!close) open.push(name);
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}

describe("announcement", () => {
  it("writes the full message", () => {
    const message = announcement(giveaway(), now);
    expect(message.html).toBe(
      [
        "<b>DEATHLOOP</b>",
        "Free to keep on Epic Games. Normally $59.99.",
        "Rated 76% positive by 12,278 players on Steam.",
        "Ends Sat 26 Dec at 18:00 Cairo time, in 20 hours.",
      ].join("\n"),
    );
    expect(message.button).toEqual({ text: "Claim on Epic Games", url: "https://store.epicgames.com/p/deathloop" });
    expect(message.photo).toContain("w=1280");
    expect(message.silent).toBe(false);
    expect(message.plain).toEqual({
      title: "DEATHLOOP is free",
      body: "Epic Games, normally $59.99. Ends in 20 hours.",
      url: "https://store.epicgames.com/p/deathloop",
    });
  });

  it("names the countries that cannot have it, unless there are too many", () => {
    const html = (...notIn: string[][]) => announcement(giveaway({ offers: notIn.map((codes, i) => ({ ...windows, id: String(i), notIn: codes })) }), now).html;
    expect(html(["RU"])).toContain("\nNot available in Russia.");
    expect(html(["TW", "SA", "BA"])).toContain("\nNot available in Bosnia &amp; Herzegovina, Saudi Arabia and Taiwan.");
    expect(html(["DE", "FR", "IT", "ES", "PT", "NL", "BE", "AT", "FI", "EE"])).toContain(
      "\nNot available in Austria, Belgium, Estonia, Finland, France, Germany, Italy, Netherlands and 2 more countries.",
    );
    expect(html([])).not.toContain("Not available");
    expect(html(["RU", "SA"], ["SA"])).toContain("\nNot available in Saudi Arabia.");
    expect(announcement(giveaway({ offers: [windows, { ...android, notIn: ["SA"] }] }), now).html).not.toContain("Not available");
  });

  it("leaves out what is unknown", () => {
    const message = announcement(giveaway({ priceCents: null, ratingPercent: null, ratingCount: null, imageUrl: null }), now);
    expect(message.html).toBe(
      ["<b>DEATHLOOP</b>", "Free to keep on Epic Games.", "Ends Sat 26 Dec at 18:00 Cairo time, in 20 hours."].join("\n"),
    );
    expect(message.photo).toBeNull();
    expect(message.plain.body).toBe("Epic Games. Ends in 20 hours.");
  });

  it("names only the mobile platforms the game has", () => {
    const both = announcement(giveaway({ device: "mobile", platforms: ["android", "ios"] }), now);
    expect(both.html).toContain("Free to keep on Epic Games for Android and iPhone.");
    const android = announcement(giveaway({ device: "mobile", platforms: ["android"] }), now);
    expect(android.html).toContain("Free to keep on Epic Games for Android.");
  });

  it("explains Prime games", () => {
    const message = announcement(giveaway({ store: "prime", via: "GOG", priceCents: null }), now);
    expect(message.html).toContain("Free with Amazon Prime. You redeem it on GOG.");
    expect(message.button?.text).toBe("Claim with Prime");
  });

  it("handles a day without an hour, and no end at all", () => {
    expect(announcement(giveaway({ endsExact: false }), now).html).toContain("Ends on Sat 26 Dec.");
    const lastDay = giveaway({ endsExact: false, endsAt: at("2026-12-31T23:59:00Z") });
    expect(announcement(lastDay, now).html).toContain("Ends on Thu 31 Dec.");
    expect(announcement(lastDay, now).plain.body).toContain("Ends on Thu 31 Dec.");
    expect(freeNow([lastDay], at("2026-12-31T20:00:00Z"))).toContain("ends today");
    expect(roundup({ fresh: [lastDay], closing: [], epic: [], upcoming: [], liveCount: 1 }, now)?.html).toContain("until 31 Dec");
  });

  it("writes the year only when a day alone would be misread", () => {
    const nextYear = giveaway({ endsAt: at("2027-12-31T13:08:00Z") });
    const nextWeek = giveaway({ endsAt: at("2027-01-03T18:00:00Z") });
    const weekly = { closing: [], epic: [], upcoming: [], liveCount: 1 };
    expect(announcement(nextYear, now).html).toContain("Ends Fri 31 Dec 2027 at 15:08 Cairo time, in 370 days.");
    expect(roundup({ fresh: [nextYear], ...weekly }, now)?.html).toContain("until 31 Dec 2027");
    expect(freeNow([nextYear], now)).toContain("ends on Fri 31 Dec 2027 at 15:08");
    expect(announcement(nextWeek, now).html).toContain("Ends Sun 3 Jan at 20:00 Cairo time");
    expect(roundup({ fresh: [nextWeek], ...weekly }, now)?.html).toMatch(/until 3 Jan$/m);
  });

  it("says when another website hands out keys", () => {
    const key = announcement(giveaway({ store: "other", via: "Steam", official: false, sources: ["gamerpower"] }), now);
    expect(key.html).toContain("Free to keep. You get a key for Steam, and the keys can run out. Normally $59.99.");
    expect(key.html).toContain('Found through <a href="https://www.gamerpower.com">GamerPower</a>.');
    expect(key.button?.text).toBe("Get a key for Steam");
    expect(announcement(giveaway({ store: "other" }), now).button?.text).toBe("Claim it");
    expect(announcement(giveaway({ endsAt: null }), now).html).toContain("No end date given, so claim it soon.");
  });

  it("mentions the last time it was free", () => {
    const message = announcement(giveaway({ freeBeforeAt: at("2026-06-14T12:00:00Z") }), now);
    expect(message.html.split("\n").at(-1)).toBe("It was also free in June 2026, so you may already have it.");
  });

  it("says what kind of game it is, as far as that is known", () => {
    const line = (about: Partial<Giveaway>) => announcement(giveaway(about), now).html.split("\n")[1];
    expect(line({ genres: ["Action", "Adventure"], developer: "Tom & Co", released: "Sep 13, 2021" })).toBe("<i>Action, Adventure by Tom &amp; Co (2021)</i>");
    expect(line({ genres: ["Action"], released: "Coming soon" })).toBe("<i>Action</i>");
    expect(line({ genres: [], developer: "Arkane Studios" })).toBe("<i>By Arkane Studios</i>");
    expect(line({ genres: [], released: "Sep 13, 2021" })).toBe("Free to keep on Epic Games. Normally $59.99.");
  });

  it("opens Epic's checkout with the game in it, with the store page as the second choice", () => {
    const message = announcement(giveaway({ offers: [windows] }), now);
    expect(message.button).toEqual({ text: "Claim on Epic Games", url: order(windows) });
    expect(message.more).toEqual([{ text: "Store page", url: "https://store.epicgames.com/p/deathloop" }]);
    expect(message.plain.url).toBe(order(windows));
    expect(message.giveawayId).toBe(1);
    expect(announcement(giveaway(), now).more).toBeUndefined();
  });

  it("leads straight to the page of each phone edition when only those are known", () => {
    const message = announcement({ ...calico(null), pages: PAGES }, now);
    expect(message.button).toEqual({ text: "Claim for Android", url: epicPage("calico-android-83faf9") });
    expect(message.more).toEqual([{ text: "Claim for iPhone", url: epicPage("calico-ios-868e00") }]);
    expect(message.plain.url).toBe(`${config.appUrl}/g/calico-epic-mobile`);
    const single = announcement({ ...calico(null), pages: PAGES.slice(0, 1) }, now);
    expect(single.more).toBeUndefined();
    expect(single.plain.url).toBe(epicPage("calico-android-83faf9"));
  });

  it("offers each phone edition, and explains itself on our page while nothing about them is known", () => {
    const message = announcement(calico(), now);
    expect(message.button).toEqual({ text: "Claim for Android", url: order(android) });
    expect(message.more?.map((link) => link.text)).toEqual(["Claim for iPhone", "Claim both", "Store page"]);
    expect(message.more?.[1].url).toBe(order(android, ios));
    expect(announcement(calico([android]), now).more?.map((link) => link.text)).toEqual(["Store page"]);
    const half = announcement({ ...calico([ios]), pages: PAGES }, now);
    expect(half.button).toEqual({ text: "Claim for Android", url: epicPage("calico-android-83faf9") });
    expect(half.more).toEqual([{ text: "Claim for iPhone", url: order(ios) }, expect.objectContaining({ text: "Store page" })]);
    const unknown = announcement(calico(null), now);
    expect(unknown.button).toEqual({ text: "Claim it on your phone", url: `${config.appUrl}/g/calico-epic-mobile` });
    expect(unknown.more).toBeUndefined();
  });

  it("is silent for smaller games and at night", () => {
    expect(announcement(giveaway({ tier: "good" }), now).silent).toBe(true);
    expect(announcement(giveaway(), at("2026-12-25T23:30:00Z")).silent).toBe(true);
    expect(announcement(giveaway(), at("2026-12-26T06:30:00Z")).silent).toBe(false);
  });

  it("uses Cairo time in winter and in summer", () => {
    expect(announcement(giveaway(), now).html).toContain("Ends Sat 26 Dec at 18:00 Cairo time");
    const summer = announcement(
      giveaway({ endsAt: at("2026-07-10T15:00:00Z") }),
      at("2026-07-09T15:00:00Z"),
    );
    expect(summer.html).toContain("Ends Fri 10 Jul at 18:00 Cairo time, in 24 hours.");
  });

  it("escapes tags, ampersands and quotes", () => {
    const message = announcement(giveaway({ title: 'Tom & "Jerry" <b>', store: "prime", via: "<i>GOG</i>" }), now);
    expect(message.html).toContain("<b>Tom &amp; &quot;Jerry&quot; &lt;b&gt;</b>");
    expect(message.html).toContain("You redeem it on &lt;i&gt;GOG&lt;/i&gt;.");
    expect(balanced(message.html)).toBe(true);
    expect(message.plain.title).toBe('Tom & "Jerry" <b> is free');
  });
});

describe("ended", () => {
  it("strikes the title and points to the site", () => {
    const message = ended(giveaway({ title: "A & B" }), { messageId: "77", hasPhoto: true });
    expect(message.html).toBe("<s>A &amp; B</s>\nThis giveaway has ended.");
    expect(message.button).toEqual({ text: "See what is free now", url: config.appUrl });
    expect(message.silent).toBe(true);
    expect(message.photo).toBeNull();
    expect(message.editMessageId).toBe("77");
    expect(message.editHasPhoto).toBe(true);
  });
});

describe("roundup", () => {
  const itch = giveaway({
    store: "itch",
    title: "Calico",
    url: "https://a.itch.io/calico",
    priceCents: 699,
    endsAt: at("2026-12-31T10:00:00Z"),
    tier: "small",
  });

  it("is skipped when there is nothing to tell", () => {
    expect(roundup({ fresh: [], closing: [], epic: [], upcoming: [upcoming()], liveCount: 3 }, now)).toBeNull();
  });

  it("groups the games", () => {
    const message = roundup(
      { fresh: [itch], closing: [giveaway()], epic: [], upcoming: [upcoming(), upcoming({ mystery: false, title: "Hades" })], liveCount: 24 },
      now,
    );
    expect(message?.html).toBe(
      [
        "<b>Evening roundup, Fri 25 Dec</b>",
        "",
        "<b>Last chance</b>",
        '<a href="https://store.epicgames.com/p/deathloop">DEATHLOOP</a> on Epic Games, ends tomorrow at 18:00',
        "",
        "<b>Also free</b>",
        '<a href="https://a.itch.io/calico">Calico</a> on itch.io, normally $6.99, until 31 Dec',
        "",
        "<b>Coming up</b>",
        "A mystery game on Epic Games, tomorrow at 18:00",
        "Hades on Epic Games, tomorrow at 18:00",
        "",
        `<a href="${config.appUrl}">All 24 free games</a>`,
      ].join("\n"),
    );
    expect(message?.silent).toBe(true);
    expect(message?.photo).toBeNull();
  });

  it("puts the day's Epic games into one order, without the iPhone edition that would stop it", () => {
    const quiet = { fresh: [], closing: [], upcoming: [], liveCount: 2 };
    const message = roundup({ ...quiet, epic: [giveaway({ offers: [windows] }), calico([ios]), calico()] }, now)!;
    expect(message.button).toEqual({ text: "Claim all 2 on Epic Games", url: `${config.appUrl}/epic?g=1.2` });
    expect(message.html).toContain("<b>Epic Games</b>\nOne order claims all 2 new games. Epic refuses the order if you already have one of them.");
    expect(message.html).toContain(`<a href="${config.appUrl}/?store=epic#epic">leave that one out</a>`);
    expect(balanced(message.html)).toBe(true);
    expect(roundup({ ...quiet, epic: [giveaway({ offers: [windows] }), calico([ios]), calico(null)] }, now)).toBeNull();
  });

  it("says that the order leaves out what a country cannot have, when there is such a game", () => {
    const epic = [giveaway({ offers: [{ ...windows, notIn: ["RU"] }] }), calico()];
    const { html } = roundup({ fresh: [], closing: [], upcoming: [], liveCount: 2, epic }, now)!;
    expect(html).toContain("all 2 new games. What Epic does not offer in your country stays out by itself. Epic refuses");
    expect(epicNow(epic, now).html).toContain("What Epic does not offer in your country stays out by itself.");
  });

  it("shows at most fifteen lines per group", () => {
    const fresh = Array.from({ length: 22 }, (_, i) => giveaway({ store: "itch", title: `Game ${i}`, url: `https://a.itch.io/g${i}` }));
    const html = roundup({ fresh, closing: [], epic: [], upcoming: [], liveCount: 22 }, now)!.html;
    expect(html).toContain("Game 14<");
    expect(html).not.toContain("Game 15<");
    expect(html).toContain("and 7 more on the site");
  });

  it("stays under the Telegram limit with balanced tags whatever the input", () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      giveaway({ title: `Game ${i} ${'<"&>'.repeat(80)}`, url: `https://a.itch.io/${"q".repeat(300)}?a="${i}"&b=<c>` }),
    );
    const message = roundup(
      { fresh: many, closing: many, epic: [], upcoming: many.map((g) => upcoming({ mystery: false, title: g.title })), liveCount: 400 },
      now,
    )!;
    expect(message.html.length).toBeLessThan(4096);
    expect(balanced(message.html)).toBe(true);
    expect(message.html).not.toMatch(/<(?![/]?(b|s|i|a)[ >])/);
    expect(message.html.endsWith(`<a href="${config.appUrl}">All 400 free games</a>`)).toBe(true);
  });

  it("escapes quotes inside links", () => {
    const html = roundup({ fresh: [giveaway({ url: 'https://x.io/"><script>' })], closing: [], epic: [], upcoming: [], liveCount: 1 }, now)!.html;
    expect(html).toContain('<a href="https://x.io/&quot;&gt;&lt;script&gt;">');
  });
});

describe("other messages", () => {
  it("writes owner notices loudly and escaped", () => {
    const message = ownerNotice("GOG is not answering", ["Last error: <html> 502"]);
    expect(message.html).toBe("<b>GOG is not answering</b>\nLast error: &lt;html&gt; 502");
    expect(message.silent).toBe(false);
  });

  it("lists what is free now", () => {
    const html = freeNow([giveaway()], now);
    expect(html).toContain('<a href="https://store.epicgames.com/p/deathloop">DEATHLOOP</a> on Epic Games, normally $59.99, ends tomorrow at 18:00');
    expect(html).toContain(`<a href="${config.appUrl}">All 1 free game</a>`);
  });

  it("leaves out what somebody has, and says so", () => {
    const some = freeNow([giveaway()], now, 3);
    expect(some).toContain("3 more you already have, see /mine.");
    expect(some).toContain("All 4 free games</a>");
    expect(freeNow([], now, 2)).toMatch(/^You already have everything that is free right now\./);
    expect(freeNow([], now)).toMatch(/^Nothing is free right now\./);
  });

  it("offers one order for Epic when there is more than one game to put into it", () => {
    const both = epicNow([giveaway({ offers: [windows] }), calico()], now);
    expect(both.button).toEqual({ text: "Claim all 2 at once", url: `${config.appUrl}/epic?g=1.2` });
    expect(both.html).not.toContain("country");
    expect(both.html).toContain(`<a href="${order(windows).replace("&", "&amp;")}">DEATHLOOP</a> normally $59.99, ends tomorrow at 18:00`);
    expect(both.html).toContain("Epic refuses the whole order");
    const one = epicNow([giveaway({ offers: [windows] })], now);
    expect(one.button).toBeNull();
    expect(one.html).not.toContain("refuses");
    const phone: Giveaway = { ...calico(null), url: "https://store.epicgames.com/en-US/mobile", sources: ["gamerpower"] };
    const mixed = epicNow([giveaway({ offers: [windows] }), phone], now).html;
    expect(mixed).toContain(`/g/${phone.slug}">Calico</a> on your phone, `);
    expect(mixed).not.toContain("en-US/mobile");
    const known = epicNow([{ ...phone, pages: PAGES }], now).html;
    expect(known).toContain(
      `Calico for <a href="${epicPage("calico-android-83faf9")}">Android</a> and <a href="${epicPage("calico-ios-868e00")}">iPhone</a>, normally $59.99, `,
    );
    expect(mixed).toContain("found through");
    expect(epicNow([], now, 1).html).toContain("already have everything");
    expect(epicNow([], now).html).toContain("Nothing is free on Epic Games");
  });

  it("turns the tags into Discord markdown", () => {
    expect(toMarkdown('<b>A *b*</b> <s>x</s> <a href="https://a.io/(1)?q=&amp;">T &amp; U</a>')).toBe(
      "**A \\*b\\*** ~~x~~ [T & U](https://a.io/%281%29?q=&)",
    );
  });
});
