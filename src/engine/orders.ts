import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Giveaway, giveaways } from "../db/schema.ts";
import { storeLink } from "./identity.ts";
import { onePerEdition } from "./merge.ts";
import type { EpicOffer, FetchContext } from "./types.ts";

/** One edition of a free game, by its page at Epic. */
export interface OrderQuestion {
  platform: EpicOffer["platform"];
  slug: string;
  title: string;
  freeSince: Date;
}

/** Null while the order number is not known, and when the page sells something else. */
export type AskOrder = (ctx: FetchContext, question: OrderQuestion) => Promise<EpicOffer | null>;

/** The countries where Epic does not sell this offer. Null while that is not known. */
export type AskCountries = (ctx: FetchContext, offerId: string) => Promise<string[] | null>;

const PER_PASS = 12;

const liveAtEpic = (db: Db) =>
  db
    .select()
    .from(giveaways)
    .where(and(eq(giveaways.store, "epic"), isNull(giveaways.endedAt)))
    .orderBy(desc(giveaways.id));

function questionsAbout(g: Giveaway): OrderQuestion[] {
  const slug = storeLink(g.url)?.ref?.replace(/^epic:/, "");
  const pages = g.device === "mobile" ? (g.pages ?? []) : slug ? [{ platform: "windows" as const, slug }] : [];
  return pages
    .filter((page) => !g.offers?.some((offer) => offer.platform === page.platform))
    .map((page) => ({ ...page, title: g.title, freeSince: g.startsAt ?? g.firstSeenAt }));
}

/**
 * With its order number a game opens in Epic's checkout, and several fit in one order.
 * Asks for those nobody named, newest games first. Returns the games that just got one.
 */
export async function findOrders(db: Db, ask: AskOrder, ctx: FetchContext): Promise<Giveaway[]> {
  const live = await liveAtEpic(db);
  const asked = live.flatMap((g) => questionsAbout(g).map((question) => ({ g, question }))).slice(0, PER_PASS);
  const answers = await Promise.allSettled(asked.map(({ question }) => ask(ctx, question)));

  const found: Giveaway[] = [];
  for (const g of new Set(asked.map((one) => one.g))) {
    const fresh = answers.flatMap((answer, i) => (asked[i].g === g && answer.status === "fulfilled" && answer.value) || []);
    if (!fresh.length) continue;
    const offers = onePerEdition([...(g.offers ?? []), ...fresh]);
    const [row] = await db.update(giveaways).set({ offers }).where(eq(giveaways.id, g.id)).returning();
    found.push(row);
  }
  const failure = answers.find((answer) => answer.status === "rejected");
  if (failure && !found.length) throw failure.reason;
  return found;
}

/**
 * Epic does not sell every game everywhere, and refuses a whole order when the buyer's country cannot have one game in it.
 * Asked once for each order number.
 */
export async function findCountries(db: Db, ask: AskCountries, ctx: FetchContext): Promise<void> {
  const live = await liveAtEpic(db);
  const asked = live.flatMap((g) => (g.offers ?? []).filter((offer) => !offer.notIn).map(({ id }) => ({ g, id }))).slice(0, PER_PASS);
  const answers = await Promise.allSettled(asked.map(({ id }) => ask(ctx, id)));

  const known = new Map(answers.flatMap((answer, i) => (answer.status === "fulfilled" && answer.value ? [[asked[i].id, answer.value]] : [])));
  for (const g of new Set(asked.filter(({ id }) => known.has(id)).map((one) => one.g))) {
    const offers = g.offers!.map((offer) => ({ ...offer, notIn: offer.notIn ?? known.get(offer.id) }));
    await db.update(giveaways).set({ offers }).where(eq(giveaways.id, g.id));
  }
  const failure = answers.find((answer) => answer.status === "rejected");
  if (failure) throw failure.reason;
}
