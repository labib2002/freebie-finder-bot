import type { MetadataRoute } from "next";
import { config } from "../config.ts";
import { database } from "../db/client.ts";
import { getHome } from "../db/queries.ts";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const home = await getHome(await database());
  return [
    { url: `${config.appUrl}/`, changeFrequency: "hourly", priority: 1 },
    { url: `${config.appUrl}/how`, changeFrequency: "monthly", priority: 0.3 },
    { url: `${config.appUrl}/status`, changeFrequency: "hourly", priority: 0.2 },
    ...[...home.live, ...home.prime].map((g) => ({
      url: `${config.appUrl}/g/${g.slug}`,
      lastModified: g.firstSeenAt,
      changeFrequency: "daily" as const,
      priority: g.tier === "small" ? 0.4 : 0.7,
    })),
  ];
}
