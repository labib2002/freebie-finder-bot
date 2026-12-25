import type { LoginKind } from "../db/schema.ts";
import type { Device, Store } from "../engine/types.ts";
import type { Code } from "../site/qr.ts";

/** A game somebody has, as the browser keeps it. Times are epoch milliseconds. */
export interface Owned {
  /** gameKey() of the giveaway. */
  game: string;
  slug: string;
  title: string;
  store: Store;
  device: Device;
  priceCents: number | null;
  imageUrl: string | null;
  at: number;
}

/** GET /api/me */
export interface Me {
  /** Null when nobody is signed in. */
  person: { name: string | null; ways: { kind: LoginKind; label: string | null }[] } | null;
  /** Newest first. */
  owned: Owned[];
}

/** POST /api/me/games. `add` takes slugs, so only games we know can be stored. */
export interface GamesChange {
  add?: { slug: string; at: number }[];
  drop?: string[];
}

/** POST /api/me/telegram */
export interface TelegramSignIn {
  /** Opens the bot. */
  link: string;
  /** The same link, for the phone. */
  code: Code;
  /** The person picks this number in the bot. */
  number: number;
  expiresAt: number;
}

/** GET /api/me/telegram, asked every two seconds. "done" also sets the session cookie. */
export interface TelegramAnswer {
  state: "waiting" | "done" | "refused" | "expired";
}
