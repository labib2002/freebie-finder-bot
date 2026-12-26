import { describe, expect, it } from "vitest";
import type { EpicOffer } from "../src/engine/types.ts";
import { closedIn, countriesText, countryName, orderedEdition } from "../src/format.ts";
import { type Time, otherPlace, timesFree } from "../src/site/before.ts";
import type { Item } from "../src/site/item.ts";
import { companions, gamesIn, goesIn, linesOf } from "../src/site/order-lines.ts";
import { NOTHING, take } from "../src/site/owned.ts";

const NOW = Date.parse("2026-12-26T10:00:00Z");
const offer = (id: string, more: Partial<EpicOffer> = {}): EpicOffer => ({ namespace: "ns", id, platform: "windows", ...more });
const item = (slug: string, offers: EpicOffer[] | null, more: Partial<Item> = {}): Item => ({
  slug,
  game: `epic:pc:${slug}`,
  title: slug,
  store: "epic",
  device: "pc",
  platforms: ["windows"],
  url: `https://store.epicgames.com/p/${slug}`,
  offers,
  pages: null,
  priceCents: 999,
  imageUrl: null,
  blurb: null,
  genres: [],
  rating: null,
  via: null,
  tier: "good",
  startsAt: null,
  endsAt: NOW + 3_600_000,
  endsExact: true,
  firstSeenAt: NOW - 3_600_000,
  endedAt: null,
  ...more,
});

const loop = item("loop", [offer("loop", { notIn: ["RU"] })]);
const courier = item("courier", [offer("courier", { notIn: ["RU", "SA"] })]);
const bunny = item("bunny", [offer("bunny")]);
const calico = item("calico", [offer("calico-a", { platform: "android", notIn: [] }), offer("calico-i", { platform: "ios", notIn: [] })], { device: "mobile" });
const all = [loop, courier, bunny, calico];

describe("one order for several Epic games", () => {
  const ordered = (country: string | null, mine = NOTHING) => linesOf(loop, all, mine, country, NOW).filter(goesIn).map((line) => line.offer.id);

  it("starts with the game itself and never ticks an iPhone edition", () => {
    expect(linesOf(calico, all, NOTHING, null, NOW).map((line) => line.key)).toEqual(["ns calico-a", "ns calico-i", "ns loop", "ns courier", "ns bunny"]);
    expect(ordered(null)).toEqual(["loop", "courier", "bunny", "calico-a"]);
  });

  it("leaves out what the visitor's country cannot have, and what they own", () => {
    expect(ordered("EG")).toEqual(["loop", "courier", "bunny", "calico-a"]);
    expect(ordered("SA")).toEqual(["loop", "bunny", "calico-a"]);
    expect(ordered("SA", take(NOTHING, [bunny], NOW))).toEqual(["loop", "calico-a"]);
    const lines = linesOf(loop, all, take(NOTHING, [bunny], NOW), "SA", NOW);
    expect(lines.map((line) => [line.item.slug, line.mine, line.closed])).toEqual([
      ["loop", false, false],
      ["courier", false, true],
      ["bunny", true, false],
      ["calico", false, false],
      ["calico", false, false],
    ]);
  });

  it("knows only Epic games that are still free and have an order number", () => {
    const others = [item("over", [offer("over")], { endsAt: NOW }), item("no-number", null), item("steam", [offer("steam")], { store: "steam" }), bunny];
    expect(linesOf(loop, others, NOTHING, null, NOW).map((line) => line.item.slug)).toEqual(["loop", "bunny"]);
  });

  it("offers company only to a game that can be claimed itself", () => {
    const company = (first: Item, country: string | null, mine = NOTHING, others = all) => companions(linesOf(first, others, mine, country, NOW), first);
    expect(company(loop, "EG")).toBe(3);
    expect(company(loop, "SA")).toBe(2);
    expect(company(loop, "RU")).toBe(0);
    expect(company(courier, "SA")).toBe(0);
    expect(company(loop, "EG", take(NOTHING, [loop], NOW))).toBe(0);
    expect(company(loop, "SA", NOTHING, [loop, courier])).toBe(0);
    expect(company(item("phone", [offer("i", { platform: "ios" })]), "EG")).toBe(0);
  });

  it("counts a game with two editions once", () => {
    expect(gamesIn(linesOf(calico, [], NOTHING, null, NOW)).map((game) => game.slug)).toEqual(["calico"]);
  });
});

describe("countries", () => {
  it("picks an edition that is sold there", () => {
    const editions = [offer("i", { platform: "ios" }), offer("w", { notIn: ["SA"] }), offer("a", { platform: "android" })];
    expect(orderedEdition(editions)?.id).toBe("w");
    expect(orderedEdition(editions, "SA")?.id).toBe("a");
    expect(orderedEdition([offer("w", { notIn: ["SA"] })], "SA")).toBeNull();
    expect(orderedEdition(null, "SA")).toBeNull();
  });

  it("calls a game closed only where none of its editions is sold", () => {
    expect(closedIn(null)).toEqual([]);
    expect(closedIn([offer("a")])).toEqual([]);
    expect(closedIn([offer("a", { notIn: ["RU", "SA"] }), offer("b", { notIn: ["SA", "TW"] })])).toEqual(["SA"]);
    expect(closedIn([offer("a", { notIn: ["RU"] }), offer("b")])).toEqual([]);
  });

  it("writes their names", () => {
    expect(countryName("SA")).toBe("Saudi Arabia");
    expect(countriesText(["SA"], 3)).toBe("Saudi Arabia");
    expect(countriesText(["TW", "SA", "RU", "KR"], 3)).toBe("Russia, Saudi Arabia, South Korea and Taiwan");
    expect(countriesText(["TW", "SA", "RU", "KR", "ID"], 3)).toBe("Indonesia, Russia, Saudi Arabia and 2 more countries");
  });
});

describe("earlier times it was free", () => {
  const time = (from: string, to: string, more: Partial<Time> = {}): Time => ({ from, to, slug: null, place: null, ...more });

  it("says where, when it was another shop or device", () => {
    const here = { store: "epic", device: "mobile" } as const;
    expect(otherPlace(here, {})).toBeNull();
    expect(otherPlace(here, here)).toBeNull();
    expect(otherPlace(here, { device: "pc" })).toBe("for PC");
    expect(otherPlace(here, { store: "prime", device: "pc" })).toBe("on Amazon Prime for PC");
    expect(otherPlace({ store: "epic", device: "pc" }, { store: "other", device: "pc" })).toBe("in another shop");
  });

  it("lists each one once, newest first, and prefers our own because it has a page", () => {
    const ours = [time("2026-12-25", "2026-12-26", { slug: "loop-epic" })];
    const theirs = [time("2025-06-05", "2025-06-12"), time("2026-12-24", "2026-12-25"), time("2026-12-25", "2026-12-26", { place: "on Steam" })];
    expect(timesFree(ours, theirs).map((t) => [t.from, t.slug, t.place])).toEqual([
      ["2026-12-25", "loop-epic", null],
      ["2026-12-25", null, "on Steam"],
      ["2025-06-05", null, null],
    ]);
  });
});
