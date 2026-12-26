import { and, eq, inArray } from "drizzle-orm";
import { config } from "../../config.ts";
import { database } from "../../db/client.ts";
import { claimable } from "../../db/queries.ts";
import { giveaways } from "../../db/schema.ts";
import { epicOrder, orderedEdition } from "../../format.ts";
import { countryOf } from "../country.ts";

export const dynamic = "force-dynamic";

const MOST = 40;

async function orderFor(ids: number[], country: string | null): Promise<string | null> {
  if (!ids.length) return null;
  const db = await database();
  const games = await db
    .select({ id: giveaways.id, offers: giveaways.offers })
    .from(giveaways)
    .where(and(claimable(new Date()), eq(giveaways.store, "epic"), inArray(giveaways.id, ids)));
  const offers = ids.flatMap((id) => orderedEdition(games.find((g) => g.id === id)?.offers ?? null, country) ?? []);
  return offers.length ? epicOrder(offers) : null;
}

/** The order button in our messages, "/epic?g=12.15.17". What is still free, and sold where the reader is, goes into Epic's checkout. */
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("g") ?? "";
  const ids = [...new Set(asked.split(".").filter((id) => /^\d{1,9}$/.test(id)).map(Number))].slice(0, MOST);
  const order = await orderFor(ids, countryOf(request)).catch((error) => {
    console.error("Order link", error);
    return null;
  });
  return new Response(null, {
    status: 302,
    headers: { Location: order ?? `${config.appUrl}/?store=epic#epic`, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" },
  });
}
