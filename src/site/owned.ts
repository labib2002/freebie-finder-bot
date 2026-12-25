import type { GamesChange, Me, Owned } from "../people/api.ts";
import type { Item } from "./item.ts";

/** What this browser remembers. The rules live here, without a browser, so they can be tested. */
export interface Mine {
  /** Newest first. */
  owned: Owned[];
  /** Set while signed in. */
  person: Me["person"];
  /** Changes the server has not heard of yet. Only used while signed in. */
  waiting: { add: { slug: string; game: string; at: number }[]; drop: string[] };
  /** Games whose claim link was followed, until the person says how it went. */
  opened: { game: Omit<Owned, "at">; at: number }[];
  /** Leave out what the person has. */
  hide: boolean;
}

export const NOTHING: Mine = { owned: [], person: null, waiting: { add: [], drop: [] }, opened: [], hide: false };

export type Game = Pick<Item, "game" | "slug" | "title" | "store" | "device" | "priceCents" | "imageUrl">;

export const gameOf = ({ game, slug, title, store, device, priceCents, imageUrl }: Game): Omit<Owned, "at"> => ({
  game,
  slug,
  title,
  store,
  device,
  priceCents,
  imageUrl,
});

const isOwned = (value: unknown): value is Owned => {
  const o = value as Owned | null;
  return typeof o === "object" && o !== null && typeof o.game === "string" && typeof o.slug === "string" && typeof o.title === "string" && typeof o.at === "number";
};

/** Reads what was stored. Anything unreadable counts as nothing. */
export function recall(text: string | null): Mine {
  if (!text) return NOTHING;
  try {
    const stored = JSON.parse(text) as Partial<Mine>;
    return {
      owned: Array.isArray(stored.owned) ? stored.owned.filter(isOwned) : [],
      person: stored.person && Array.isArray(stored.person.ways) ? stored.person : null,
      waiting: {
        add: Array.isArray(stored.waiting?.add) ? stored.waiting.add : [],
        drop: Array.isArray(stored.waiting?.drop) ? stored.waiting.drop : [],
      },
      opened: Array.isArray(stored.opened) ? stored.opened.filter((o) => typeof o?.game?.slug === "string") : [],
      hide: stored.hide === true,
    };
  } catch {
    return NOTHING;
  }
}

const newestFirst = (owned: Owned[]) => [...owned].sort((a, b) => b.at - a.at);

export function take(mine: Mine, games: Game[], at: number): Mine {
  const fresh = games.filter((g) => !mine.owned.some((o) => o.game === g.game)).map((g) => ({ ...gameOf(g), at }));
  const settled = new Set(games.map((g) => g.game));
  return {
    ...mine,
    owned: newestFirst([...fresh, ...mine.owned]),
    opened: mine.opened.filter((o) => !settled.has(o.game.game)),
    waiting: mine.person
      ? {
          add: [...mine.waiting.add, ...fresh.map(({ slug, game }) => ({ slug, game, at }))],
          drop: mine.waiting.drop.filter((game) => !settled.has(game)),
        }
      : mine.waiting,
  };
}

export function giveUp(mine: Mine, game: string): Mine {
  return {
    ...mine,
    owned: mine.owned.filter((o) => o.game !== game),
    waiting: mine.person
      ? { add: mine.waiting.add.filter((a) => a.game !== game), drop: [...mine.waiting.drop.filter((d) => d !== game), game] }
      : mine.waiting,
  };
}

export function follow(mine: Mine, games: Game[], at: number): Mine {
  const wanted = games.filter((g) => !mine.owned.some((o) => o.game === g.game));
  const slugs = new Set(wanted.map((g) => g.slug));
  return { ...mine, opened: [...mine.opened.filter((o) => !slugs.has(o.game.slug)), ...wanted.map((g) => ({ game: gameOf(g), at }))] };
}

/** Everything this browser knows goes up with the first request after signing in. */
export const signedIn = (mine: Mine): Mine => ({
  ...mine,
  person: mine.person ?? { name: null, ways: [] },
  waiting: { add: mine.owned.map(({ slug, game, at }) => ({ slug, game, at })), drop: [] },
});

/** The most games one request may carry, each way. */
export const AT_ONCE = 500;

export const nextLoad = ({ waiting }: Mine): Mine["waiting"] => ({
  add: waiting.add.slice(0, AT_ONCE),
  drop: waiting.drop.slice(0, AT_ONCE),
});

export const toSend = ({ add, drop }: Mine["waiting"]): GamesChange | null =>
  add.length || drop.length ? { add: add.map(({ slug, at }) => ({ slug, at })), drop } : null;

/** The server's list wins, except for what changed here since `sent` left. */
export function heard(mine: Mine, me: Me, sent: Mine["waiting"]): Mine {
  if (!me.person) return { ...mine, person: null, waiting: { add: [], drop: [] } };
  const waiting = {
    add: mine.waiting.add.filter((a) => !sent.add.some((s) => s.game === a.game && s.at === a.at)),
    drop: mine.waiting.drop.filter((game) => !sent.drop.includes(game)),
  };
  const local = mine.owned.filter((o) => waiting.add.some((a) => a.game === o.game));
  const remote = me.owned.filter((o) => !waiting.drop.includes(o.game) && !local.some((l) => l.game === o.game));
  return { ...mine, person: me.person, owned: newestFirst([...local, ...remote]), waiting };
}

export type Standing =
  | { kind: "none" }
  /** `before`: from an earlier giveaway of this game, so there is nothing to claim now. */
  | { kind: "here"; at: number; before: boolean }
  | { kind: "elsewhere"; at: number; owned: Owned };

const titlePart = (game: string) => game.split(":").slice(2).join(":");

/** Whether the person has this game, here or in another shop. */
export function standing(mine: Mine, item: Pick<Item, "game" | "slug" | "startsAt" | "firstSeenAt">): Standing {
  const here = mine.owned.find((o) => o.slug === item.slug) ?? mine.owned.find((o) => o.game === item.game);
  if (here) return { kind: "here", at: here.at, before: here.at < Math.min(item.startsAt ?? item.firstSeenAt, item.firstSeenAt) };
  const title = titlePart(item.game);
  const other = title ? mine.owned.find((o) => titlePart(o.game) === title) : undefined;
  return other ? { kind: "elsewhere", at: other.at, owned: other } : { kind: "none" };
}
