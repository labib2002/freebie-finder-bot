import { describe, expect, it } from "vitest";
import { identityKeys, storeLink, titleKey } from "../src/engine/identity.ts";
import { mergeFindings } from "../src/engine/merge.ts";
import { sameGameOnSteam, tierOf } from "../src/engine/verdict.ts";
import { at, finding } from "./helpers.ts";

describe("title keys", () => {
  it.each([
    ["The Battle of Polytopia", "Battle of Polytopia"],
    ["STAR WARS™ Battlefront® II", "Star Wars Battlefront II"],
    ["Tom Clancy's Ghost Recon", "Tom Clancy’s Ghost Recon"],
    ["Pokémon Café", "Pokemon Cafe"],
    ["Dungeons & Dragons", "Dungeons and Dragons"],
    ["PInlody Midnight Gold", "Pinlody Midnight Gold"],
    ["Warhammer 40,000: Space Marine – Master Crafted Edition", "Warhammer 40,000 Space Marine - Master Crafted Edition"],
  ])("treats %s and %s as one game", (a, b) => {
    expect(titleKey(a)).toBe(titleKey(b));
  });

  it("keeps different games apart, including the ones the old bot mixed up", () => {
    const titles = ["東方紅魔郷", "ファイナルソード", "لعبة", "Горький", "Steam", "The Game", "Beta Pack", "Portal", "Portal 2", "Free Key"];
    const keys = titles.map(titleKey);
    expect(new Set(keys).size).toBe(titles.length);
    expect(keys.every(Boolean)).toBe(true);
  });
});

describe("store links", () => {
  it.each([
    ["https://store.epicgames.com/en-US/p/deathloop", "epic", "epic:deathloop"],
    ["https://store.epicgames.com/en-US/free-games", "epic", null],
    ["https://store.steampowered.com/app/1252330/DEATHLOOP/", "steam", "steam:1252330"],
    ["https://www.gog.com/en/game/memoria", "gog", "gog:memoria"],
    ["https://www.gog.com/en/#giveaway", "gog", null],
    ["https://someone.itch.io/rulebound", "itch", "itch:someone/rulebound"],
    ["https://itch.io/s/123/winter-sale", "itch", null],
    ["https://freebies.indiegala.com/last-room", "indiegala", "indiegala:last-room"],
    ["https://store.epicgames.com/en-US/p/100%-orange", "epic", "epic:100%-orange"],
  ])("reads %s", (url, store, ref) => {
    expect(storeLink(url)).toEqual({ store, ref });
  });

  it("does not fall for look-alike hosts or broken addresses", () => {
    expect(storeLink("https://steampowered.com.evil.example/app/1")).toBeNull();
    expect(storeLink("https://notgog.com/game/memoria")).toBeNull();
    expect(storeLink("https://www.gamerpower.com/open/deathloop")).toBeNull();
    expect(storeLink("not a url")).toBeNull();
  });
});

describe("merging what several sources say", () => {
  const epic = finding({
    source: "epic",
    ref: "b147",
    title: "DEATHLOOP",
    url: "https://store.epicgames.com/en-US/p/deathloop",
    endsAt: at("2026-12-26T16:00:00Z"),
    endsExact: true,
  });
  const gamerpower = finding({
    ref: "3911",
    title: "Deathloop",
    url: "https://store.epicgames.com/en-US/p/deathloop",
    endsAt: at("2026-12-26T23:59:00Z"),
    priceCents: 5999,
    blurb: "A loop.",
  });

  it("makes one giveaway with the store's deadline and the aggregator's price", () => {
    const merged = mergeFindings([gamerpower, epic]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      title: "DEATHLOOP",
      official: true,
      priceCents: 5999,
      priceOfficial: false,
      blurb: "A loop.",
      endsExact: true,
      sources: ["epic", "gamerpower"],
    });
    expect(merged[0].endsAt).toEqual(at("2026-12-26T16:00:00Z"));
  });

  it("joins two findings through a third one that knows both", () => {
    const byTitle = finding({ title: "Some Game" });
    const byLink = finding({ title: "Some Game: Definitive Edition", url: "https://store.epicgames.com/p/some-game" });
    const both = finding({ source: "epic", title: "Some Game", url: "https://store.epicgames.com/en-US/p/some-game" });
    expect(mergeFindings([byTitle, byLink, both])).toHaveLength(1);
  });

  it("keeps the same game apart when shops or devices differ", () => {
    const steam = finding({ source: "steam", store: "steam", title: "DEATHLOOP", steamAppId: 1252330, url: "https://store.steampowered.com/app/1252330/" });
    const mobile = finding({ device: "mobile", platforms: ["android"], title: "DEATHLOOP", url: "https://store.epicgames.com/en-US/p/deathloop-android-1" });
    expect(mergeFindings([epic, steam, mobile])).toHaveLength(3);
  });

  it("does not join every Prime game through the shared claim page", () => {
    const claims = "https://luna.amazon.com/claims/home";
    const games = ["Bloodshed", "Unrailed!"].map((title) => finding({ source: "prime", store: "prime", title, url: claims }));
    expect(mergeFindings(games)).toHaveLength(2);
    expect(identityKeys(games[0])).not.toContain(claims);
  });
});

describe("verdict", () => {
  const judge = (input: Partial<Parameters<typeof tierOf>[0]>) =>
    tierOf({ store: "epic", official: false, priceCents: null, rating: null, ...input });

  it.each([
    ["DEATHLOOP on Epic", { official: true, priceCents: 5999, rating: { percent: 76, count: 12278 } }, "big"],
    ["a loved indie game", { store: "gog", official: true, priceCents: 1499, rating: { percent: 97, count: 80000 } }, "big"],
    ["an expensive game nobody rated yet, from the store", { official: true, priceCents: 5999 }, "big"],
    ["an expensive game only an aggregator mentions", { priceCents: 7999 }, "good"],
    ["Memoria on GOG", { store: "gog", official: true, priceCents: 1999, rating: { percent: 87, count: 1300 } }, "good"],
    ["Epic's weekly small game", { official: true, priceCents: 499 }, "good"],
    ["an unknown cheap game on Epic", { priceCents: 699 }, "small"],
    ["an expensive game players dislike", { official: true, priceCents: 6999, rating: { percent: 31, count: 9000 } }, "small"],
    ["filler with an invented price", { store: "indiegala", priceCents: 2999 }, "small"],
    ["a well-liked game on a small store", { store: "stove", priceCents: 2499, rating: { percent: 88, count: 1100 } }, "good"],
    ["a rating from eleven people", { store: "itch", priceCents: 299, rating: { percent: 100, count: 11 } }, "small"],
  ] as const)("%s is %s", (_, input, tier) => {
    expect(judge(input)).toBe(tier);
  });

  it("does not borrow a Steam rating from an unrelated game with the same title", () => {
    expect(sameGameOnSteam("itch", 299, 1999)).toBe(false);
    expect(sameGameOnSteam("itch", 299, 299)).toBe(true);
    expect(sameGameOnSteam("indiegala", 2999, 199)).toBe(false);
    expect(sameGameOnSteam("itch", null, 299)).toBe(false);
    expect(sameGameOnSteam("epic", null, 5999)).toBe(true);
    expect(sameGameOnSteam("gog", 1999, 1999)).toBe(true);
    expect(sameGameOnSteam("gog", 1999, 199)).toBe(false);
  });

  it("knows that a phone edition costs less than the game does on Steam", () => {
    expect(sameGameOnSteam("epic", 499, 2398, true)).toBe(true);
    expect(sameGameOnSteam("epic", 1199, 1199, true)).toBe(true);
    expect(sameGameOnSteam("epic", 499, 299, true)).toBe(false);
    expect(sameGameOnSteam("epic", 499, 2398)).toBe(false);
  });
});
