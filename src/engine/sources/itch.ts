import { z } from "zod";
import type { FetchContext } from "../types.ts";
import { HttpError, dollarsToCents, getJson } from "./http.ts";

export const itchGame = z.object({
  price: z.string().nullish(),
  original_price: z.string().nullish(),
  sale: z.object({ rate: z.number(), end_date: z.string().nullish() }).nullish(),
});
export type ItchGame = z.infer<typeof itchGame>;

/** What the shop itself says about a game on this moment. */
export interface ShopRecord {
  free: boolean;
  /** Normal price in US cents, null when the shop shows another currency. */
  priceCents: number | null;
  endsAt: Date | null;
}

/** A giveaway on itch.io is a sale of 100 percent. A game that simply costs nothing is not one. */
export function itchRecord(game: ItchGame): ShopRecord {
  const free = game.sale?.rate === 100;
  const ends = free && game.sale?.end_date ? new Date(`${game.sale.end_date.trim().replace(" ", "T")}Z`) : null;
  return {
    free,
    priceCents: game.original_price?.trim().startsWith("$") ? dollarsToCents(game.original_price) : null,
    endsAt: ends && !Number.isNaN(ends.getTime()) ? ends : null,
  };
}

/** itch.io publishes the current price and sale of every game next to its page. */
export async function askItch(ctx: FetchContext, url: string): Promise<ShopRecord> {
  const { origin, pathname } = new URL(url);
  try {
    return itchRecord(await getJson(ctx, `${origin}${pathname.replace(/\/+$/, "")}/data.json`, itchGame));
  } catch (error) {
    if (error instanceof HttpError && (error.status === 404 || error.status === 410)) {
      return { free: false, priceCents: null, endsAt: null };
    }
    throw error;
  }
}
