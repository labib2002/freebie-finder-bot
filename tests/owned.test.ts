import { describe, expect, it } from "vitest";
import type { Me, Owned } from "../src/people/api.ts";
import { AT_ONCE, type Game, type Mine, NOTHING, follow, giveUp, heard, nextLoad, recall, signedIn, standing, take, toSend } from "../src/site/owned.ts";

const DAY = 86_400_000;
const game = (title: string, more: Partial<Game> = {}): Game => ({
  game: `epic:pc:${title}`,
  slug: `${title}-epic-2026-12`,
  title,
  store: "epic",
  device: "pc",
  priceCents: 1999,
  imageUrl: null,
  ...more,
});
const owned = (title: string, at: number, more: Partial<Game> = {}): Owned => ({ ...game(title, more), at });
const titles = (mine: Mine) => mine.owned.map((o) => o.title);
const person: Me["person"] = { name: "Sam", ways: [{ kind: "telegram", label: "@sam" }] };
const inside = (mine: Partial<Mine> = {}): Mine => ({ ...NOTHING, person, ...mine });

describe("the list in the browser", () => {
  it("takes games once, newest first, and gives them up again", () => {
    let mine = take(NOTHING, [game("a")], 10);
    mine = take(mine, [game("b"), game("a")], 20);
    expect(titles(mine)).toEqual(["b", "a"]);
    expect(mine.owned[1].at).toBe(10);
    expect(mine.waiting).toEqual({ add: [], drop: [] });
    expect(titles(giveUp(mine, "epic:pc:b"))).toEqual(["a"]);
  });

  it("remembers followed claim links until the question is answered", () => {
    let mine = follow(NOTHING, [game("a"), game("b")], 10);
    mine = follow(mine, [game("a")], 20);
    expect(mine.opened.map((o) => [o.game.title, o.at])).toEqual([["b", 10], ["a", 20]]);
    mine = take(mine, [game("a")], 30);
    expect(mine.opened.map((o) => o.game.title)).toEqual(["b"]);
    expect(follow(mine, [game("a")], 40).opened.map((o) => o.game.title)).toEqual(["b"]);
  });

  it("survives whatever is in the storage", () => {
    for (const text of [null, "", "nonsense", "[]", "null", "7", '{"owned":7,"opened":[null,{}],"waiting":null,"person":{}}']) {
      expect(recall(text)).toEqual(NOTHING);
    }
    const mine = follow(take(inside({ hide: true }), [game("a")], 10), [game("b")], 20);
    expect(recall(JSON.stringify(mine))).toEqual(mine);
    expect(recall(JSON.stringify({ owned: [owned("a", 1), { title: "broken" }] })).owned).toHaveLength(1);
  });
});

describe("talking to the account", () => {
  const answer = (...list: Owned[]): Me => ({ person, owned: list });

  it("sends everything after signing in and then only changes", () => {
    const mine = signedIn(take(NOTHING, [game("a")], 10));
    expect(toSend(nextLoad(mine))).toEqual({ add: [{ slug: "a-epic-2026-12", at: 10 }], drop: [] });
    const settled = heard(mine, answer(owned("a", 10), owned("old", 5)), nextLoad(mine));
    expect(titles(settled)).toEqual(["a", "old"]);
    expect(toSend(nextLoad(settled))).toBeNull();
    expect(settled.person).toEqual(person);
    expect(toSend(nextLoad(giveUp(settled, "epic:pc:old")))).toEqual({ add: [], drop: ["epic:pc:old"] });
  });

  it("keeps what changed while the request was on its way", () => {
    const before = take(inside({ owned: [owned("x", 1)] }), [game("a")], 10);
    const sent = nextLoad(before);
    const meanwhile = giveUp(take(before, [game("b")], 20), "epic:pc:x");
    const after = heard(meanwhile, answer(owned("a", 10), owned("x", 1)), sent);
    expect(titles(after)).toEqual(["b", "a"]);
    expect(toSend(nextLoad(after))).toEqual({ add: [{ slug: "b-epic-2026-12", at: 20 }], drop: ["epic:pc:x"] });
  });

  it("does not bring back a game that was dropped before the server heard of it", () => {
    const mine = giveUp(take(inside(), [game("a")], 10), "epic:pc:a");
    expect(toSend(nextLoad(mine))).toEqual({ add: [], drop: ["epic:pc:a"] });
    const again = take(mine, [game("a")], 30);
    expect(toSend(nextLoad(again))).toEqual({ add: [{ slug: "a-epic-2026-12", at: 30 }], drop: [] });
  });

  it("sends a long list in parts", () => {
    const many = Array.from({ length: AT_ONCE + 20 }, (_, i) => game(`g${i}`));
    let mine = signedIn(take(NOTHING, many, 10));
    const sizes: number[] = [];
    const server: Owned[] = [];
    for (let load = toSend(nextLoad(mine)); load; load = toSend(nextLoad(mine))) {
      sizes.push(load.add!.length);
      server.push(...load.add!.map(({ slug, at }) => owned(slug.replace("-epic-2026-12", ""), at)));
      mine = heard(mine, answer(...server), nextLoad(mine));
      expect(mine.owned).toHaveLength(many.length);
    }
    expect(sizes).toEqual([AT_ONCE, 20]);
  });

  it("keeps the list when the session is over", () => {
    const mine = take(inside(), [game("a")], 10);
    const out = heard(mine, { person: null, owned: [] }, nextLoad(mine));
    expect(titles(out)).toEqual(["a"]);
    expect(out).toMatchObject({ person: null, waiting: { add: [], drop: [] } });
  });
});

describe("what the site says about a game", () => {
  const shown = (title: string, startsAt: number | null, more: object = {}) => ({
    game: `epic:pc:${title}`,
    slug: `${title}-epic-2026-12`,
    startsAt,
    firstSeenAt: 100 * DAY,
    ...more,
  });
  const mine = take(take(NOTHING, [game("early", { slug: "early-epic-2025-06" })], 50 * DAY), [game("now")], 101 * DAY);

  it("tells an earlier claim from one of this giveaway", () => {
    expect(standing(mine, shown("now", 99 * DAY))).toMatchObject({ kind: "here", before: false });
    expect(standing(mine, shown("early", 99 * DAY))).toMatchObject({ kind: "here", before: true, at: 50 * DAY });
    expect(standing(mine, shown("early", null))).toMatchObject({ kind: "here", before: true });
    expect(standing(mine, shown("other", null))).toEqual({ kind: "none" });
  });

  it("knows the same game from another shop", () => {
    const there = standing(mine, shown("now", null, { game: "gog:pc:now", slug: "now-gog-2026-12" }));
    expect(there).toMatchObject({ kind: "elsewhere", owned: { store: "epic" } });
  });
});
