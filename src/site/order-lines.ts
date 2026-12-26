import type { EpicOffer } from "../engine/types.ts";
import { soldIn } from "../format.ts";
import type { Item } from "./item.ts";
import { type Mine, standing } from "./owned.ts";

/** One edition of a free Epic game that can go into an order with others. */
export interface Line {
  key: string;
  item: Item;
  offer: EpicOffer;
  mine: boolean;
  /** Epic does not sell it in the visitor's country. */
  closed: boolean;
}

/** `first` leads the list, whether or not it is among the others too. */
export const linesOf = (first: Item, others: Item[], mine: Mine, country: string | null, now: number): Line[] =>
  [first, ...others.filter((item) => item.slug !== first.slug)]
    .filter((item) => item.store === "epic" && (item.endsAt === null || item.endsAt > now))
    .flatMap((item) =>
      (item.offers ?? []).map((offer) => ({
        key: `${offer.namespace} ${offer.id}`,
        item,
        offer,
        mine: standing(mine, item).kind === "here",
        closed: !soldIn(offer, country),
      })),
    );

/** In the order unless the visitor unticks it. An iPhone edition would stop the whole order wherever Epic has no iPhone store. */
export const goesIn = ({ offer, mine, closed }: Line) => offer.platform !== "ios" && !mine && !closed;

export const gamesIn = (lines: Line[]): Item[] => [...new Set(lines.map((line) => line.item))];

/** How many other games can be claimed along with this one. None when this one cannot be claimed itself. */
export function companions(lines: Line[], item: Item): number {
  const games = gamesIn(lines.filter(goesIn));
  return games.some((game) => game.slug === item.slug) ? games.length - 1 : 0;
}
