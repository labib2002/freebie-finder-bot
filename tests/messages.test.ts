import { describe, expect, it } from "vitest";
import { config } from "../src/config.ts";
import type { Giveaway } from "../src/db/schema.ts";
import type { Upcoming } from "../src/engine/types.ts";
import { toMarkdown } from "../src/outlets/discord.ts";
import { announcement, ended, freeNow, ownerNotice, roundup } from "../src/outlets/messages.ts";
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
    expect(roundup({ fresh: [lastDay], closing: [], upcoming: [], liveCount: 1 }, now)?.html).toContain("until 31 Dec");
  });

  it("writes the year only when a day alone would be misread", () => {
    const nextYear = giveaway({ endsAt: at("2027-12-31T13:08:00Z") });
    const nextWeek = giveaway({ endsAt: at("2027-01-03T18:00:00Z") });
    const weekly = { closing: [], upcoming: [], liveCount: 1 };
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
    expect(message.html.split("\n").at(-1)).toBe("It was also free in June 2026.");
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
    expect(roundup({ fresh: [], closing: [], upcoming: [upcoming()], liveCount: 3 }, now)).toBeNull();
  });

  it("groups the games", () => {
    const message = roundup(
      { fresh: [itch], closing: [giveaway()], upcoming: [upcoming(), upcoming({ mystery: false, title: "Hades" })], liveCount: 24 },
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

  it("shows at most fifteen lines per group", () => {
    const fresh = Array.from({ length: 22 }, (_, i) => giveaway({ store: "itch", title: `Game ${i}`, url: `https://a.itch.io/g${i}` }));
    const html = roundup({ fresh, closing: [], upcoming: [], liveCount: 22 }, now)!.html;
    expect(html).toContain("Game 14<");
    expect(html).not.toContain("Game 15<");
    expect(html).toContain("and 7 more on the site");
  });

  it("stays under the Telegram limit with balanced tags whatever the input", () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      giveaway({ title: `Game ${i} ${'<"&>'.repeat(80)}`, url: `https://a.itch.io/${"q".repeat(300)}?a="${i}"&b=<c>` }),
    );
    const message = roundup(
      { fresh: many, closing: many, upcoming: many.map((g) => upcoming({ mystery: false, title: g.title })), liveCount: 400 },
      now,
    )!;
    expect(message.html.length).toBeLessThan(4096);
    expect(balanced(message.html)).toBe(true);
    expect(message.html).not.toMatch(/<(?![/]?(b|s|i|a)[ >])/);
    expect(message.html.endsWith(`<a href="${config.appUrl}">All 400 free games</a>`)).toBe(true);
  });

  it("escapes quotes inside links", () => {
    const html = roundup({ fresh: [giveaway({ url: 'https://x.io/"><script>' })], closing: [], upcoming: [], liveCount: 1 }, now)!.html;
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

  it("turns the tags into Discord markdown", () => {
    expect(toMarkdown('<b>A *b*</b> <s>x</s> <a href="https://a.io/(1)?q=&amp;">T &amp; U</a>')).toBe(
      "**A \\*b\\*** ~~x~~ [T & U](https://a.io/%281%29?q=&)",
    );
  });
});
