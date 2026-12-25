import { z } from "zod";
import { SOURCE_LABEL } from "../../format.ts";
import type { FetchContext, Finding, Platform, Source } from "../types.ts";
import { dollarsToCents, getJson } from "./http.ts";

const QUERY = "locale=en-US&countryCode=US&currencyCode=USD";
const PAGE_URL = `https://sections.gog.com/v1/pages/2f?${QUERY}`;
const sectionUrl = (id: string) => `https://sections.gog.com/v1/pages/2f/sections/${id}?${QUERY}`;
const catalogUrl = (title: string) =>
  `https://catalog.gog.com/v1/catalog?limit=5&query=like:${encodeURIComponent(title)}&countryCode=US&currencyCode=USD&locale=en-US`;
const CLAIM_URL = "https://www.gog.com/en/#giveaway";

const money = z.object({ baseMoney: z.object({ amount: z.string() }).nullish() }).nullish();

export const gogPage = z.object({
  sections: z.array(z.object({ sectionId: z.string(), sectionType: z.string() })),
});

export const gogGiveaway = z.object({
  properties: z.object({
    endDate: z.string().nullish(),
    product: z
      .object({
        title: z.string(),
        slug: z.string(),
        coverHorizontal: z.string().nullish(),
        operatingSystems: z.array(z.string()).nullish(),
        price: money,
      })
      .nullish(),
  }),
});
export type GogGiveaway = z.infer<typeof gogGiveaway>;

export const gogCatalog = z.object({
  products: z.array(z.object({ slug: z.string(), price: money })),
});

export const giveawaySectionId = (page: z.infer<typeof gogPage>) =>
  page.sections.find((section) => section.sectionType === "GIVEAWAY_SECTION")?.sectionId ?? null;

const SYSTEMS: Record<string, Platform> = { windows: "windows", osx: "mac", mac: "mac", linux: "linux" };

/** Null when there is no giveaway running now. */
export function parseGogGiveaway(answer: GogGiveaway, now: Date): Finding | null {
  const { product, endDate } = answer.properties;
  if (!product) return null;
  const end = endDate ? new Date(endDate) : null;
  if (end && (Number.isNaN(end.getTime()) || end <= now)) return null;
  const platforms = (product.operatingSystems ?? []).map((system) => SYSTEMS[system]).filter((p) => p !== undefined);
  return {
    source: "gog",
    ref: product.slug,
    title: product.title.trim(),
    store: "gog",
    device: "pc",
    platforms: platforms.length > 0 ? platforms : ["windows"],
    url: CLAIM_URL,
    official: true,
    startsAt: null,
    endsAt: end,
    endsExact: end !== null,
    priceCents: dollarsToCents(product.price?.baseMoney?.amount),
    imageUrl: product.coverHorizontal ?? null,
    blurb: null,
    steamAppId: null,
    rating: null,
    via: null,
  };
}

async function catalogPrice(ctx: FetchContext, title: string, slug: string): Promise<number | null> {
  try {
    const catalog = await getJson(ctx, catalogUrl(title), gogCatalog);
    return dollarsToCents(catalog.products.find((product) => product.slug === slug)?.price?.baseMoney?.amount);
  } catch {
    return null;
  }
}

export const gog: Source = {
  id: "gog",
  label: SOURCE_LABEL.gog,
  official: true,
  async collect(ctx) {
    const sectionId = giveawaySectionId(await getJson(ctx, PAGE_URL, gogPage));
    if (!sectionId) return { findings: [], upcoming: [] };
    const finding = parseGogGiveaway(await getJson(ctx, sectionUrl(sectionId), gogGiveaway), ctx.now);
    if (!finding) return { findings: [], upcoming: [] };
    finding.priceCents ??= await catalogPrice(ctx, finding.title, finding.ref);
    return { findings: [finding], upcoming: [] };
  },
};
