import { config } from "../../config.ts";
import { database } from "../../db/client.ts";
import { getHome } from "../../db/queries.ts";
import type { Giveaway } from "../../db/schema.ts";
import { GAMERPOWER, claimLinks, foundByGamerPower, onStore, price } from "../../format.ts";
import { dayUtc } from "../../site/time.ts";

const xml = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

function summary(g: Giveaway, now: Date): string {
  const parts = [g.store === "prime" ? "Free with Amazon Prime." : `Free to keep${onStore(g.store)}.`];
  if (g.store === "other" && g.via) parts.push(`You get a key for ${g.via}, and the keys can run out.`);
  if (g.priceCents) parts.push(`Normally ${price(g.priceCents)}.`);
  if (g.endsAt) parts.push(`Ends ${g.endsExact ? g.endsAt.toUTCString() : dayUtc(g.endsAt.getTime(), now.getTime())}.`);
  const more = claimLinks(g, config.appUrl).slice(1);
  if (more.length) parts.push(`${more.map(({ text, url }) => `<a href="${xml(url)}">${text}</a>`).join(", ")}.`);
  if (foundByGamerPower(g)) parts.push(`Found through <a href="${GAMERPOWER.url}">${GAMERPOWER.name}</a>.`);
  return parts.join(" ");
}

function item(g: Giveaway, now: Date): string {
  return [
    "<item>",
    `<title>${xml(`${g.title} is free${onStore(g.store)}`)}</title>`,
    `<link>${xml(claimLinks(g, config.appUrl)[0].url)}</link>`,
    `<guid isPermaLink="false">${xml(`freebie-finder:${g.slug}`)}</guid>`,
    `<pubDate>${g.firstSeenAt.toUTCString()}</pubDate>`,
    `<description>${xml(summary(g, now))}</description>`,
    ...(g.genres ?? []).map((genre) => `<category>${xml(genre)}</category>`),
    "</item>",
  ].join("\n");
}

export async function GET() {
  const now = new Date();
  const home = await getHome(await database(), now);
  const games = [...home.live, ...home.prime];
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "<channel>",
    "<title>Freebie Finder</title>",
    `<link>${xml(config.appUrl)}</link>`,
    "<description>Paid games that are free to keep right now.</description>",
    "<language>en</language>",
    `<lastBuildDate>${(home.lastPassAt ?? now).toUTCString()}</lastBuildDate>`,
    ...games.map((g) => item(g, now)),
    "</channel>",
    "</rss>",
  ].join("\n");
  return new Response(body, {
    headers: {
      "content-type": "application/rss+xml; charset=utf-8",
      "cache-control": "public, s-maxage=300, stale-while-revalidate=3600",
    },
  });
}
