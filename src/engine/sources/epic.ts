import { z } from "zod";
import { SOURCE_LABEL } from "../../format.ts";
import type { Finding, Source, SourceResult, Upcoming } from "../types.ts";
import { getJson } from "./http.ts";

const URL_FREE_GAMES =
  "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US";
const FREE_GAMES_PAGE = "https://store.epicgames.com/en-US/free-games";

const offer = z.object({
  startDate: z.string(),
  endDate: z.string(),
  discountSetting: z.object({ discountPercentage: z.number() }),
});
const offerGroups = z.array(z.object({ promotionalOffers: z.array(offer) })).nullish();
const slugged = z.array(z.object({ pageSlug: z.string().nullish() })).nullish();

const element = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  keyImages: z.array(z.object({ type: z.string(), url: z.string() })).nullish(),
  productSlug: z.string().nullish(),
  catalogNs: z.object({ mappings: slugged }).nullish(),
  offerMappings: slugged,
  customAttributes: z.array(z.object({ key: z.string(), value: z.string().nullish() })).nullish(),
  price: z.object({ totalPrice: z.object({ originalPrice: z.number() }) }).nullish(),
  promotions: z.object({ promotionalOffers: offerGroups, upcomingPromotionalOffers: offerGroups }).nullish(),
});
type Element = z.infer<typeof element>;

export const epicAnswer = z.object({
  data: z.object({ Catalog: z.object({ searchStore: z.object({ elements: z.array(element) }) }) }),
});
export type EpicAnswer = z.infer<typeof epicAnswer>;

const usableSlug = (slug: string | null | undefined) => {
  const clean = slug?.trim().replace(/\/home$/, "");
  return clean && clean !== "[]" ? clean : null;
};

export function epicSlug(item: Element): string | null {
  const candidates = [
    ...(item.catalogNs?.mappings ?? []).map((mapping) => mapping.pageSlug),
    ...(item.offerMappings ?? []).map((mapping) => mapping.pageSlug),
    item.productSlug,
    item.customAttributes?.find((attribute) => attribute.key === "com.epicgames.app.productSlug")?.value,
  ];
  return candidates.map(usableSlug).find((slug) => slug !== null) ?? null;
}

const epicLink = (slug: string | null) => (slug ? `https://store.epicgames.com/en-US/p/${slug}` : FREE_GAMES_PAGE);

const isMystery = (item: Element) => /^mystery game/i.test(item.title.trim());

function epicImage(item: Element): string | null {
  const images = item.keyImages ?? [];
  const order = isMystery(item)
    ? ["VaultClosed", "OfferImageWide", "DieselStoreFrontWide"]
    : ["OfferImageWide", "DieselStoreFrontWide", "Thumbnail", "OfferImageTall"];
  for (const type of order) {
    const found = images.find((image) => image.type === type && image.url);
    if (found) return found.url;
  }
  return null;
}

const freeOffers = (groups: z.infer<typeof offerGroups>) =>
  (groups ?? []).flatMap((group) => group.promotionalOffers).filter((o) => o.discountSetting.discountPercentage === 0);

function toFinding(item: Element, start: Date, end: Date): Finding {
  const slug = epicSlug(item);
  const description = item.description?.trim();
  const price = item.price?.totalPrice.originalPrice ?? 0;
  return {
    source: "epic",
    ref: slug ?? item.id,
    title: item.title.trim(),
    store: "epic",
    device: "pc",
    platforms: ["windows"],
    url: epicLink(slug),
    official: true,
    startsAt: start,
    endsAt: end,
    endsExact: true,
    priceCents: price > 0 ? price : null,
    imageUrl: epicImage(item),
    blurb: description && description !== item.title.trim() ? description : null,
    steamAppId: null,
    rating: null,
    via: null,
  };
}

function toUpcoming(item: Element, start: Date, end: Date): Upcoming {
  const mystery = isMystery(item);
  return {
    source: "epic",
    title: mystery ? "Mystery game" : item.title.trim(),
    mystery,
    store: "epic",
    device: "pc",
    startsAt: start,
    endsAt: end,
    imageUrl: epicImage(item),
    url: mystery ? FREE_GAMES_PAGE : epicLink(epicSlug(item)),
  };
}

export function parseEpic(answer: EpicAnswer, now: Date): SourceResult {
  const findings: Finding[] = [];
  const upcoming: Upcoming[] = [];
  for (const item of answer.data.Catalog.searchStore.elements) {
    const current = freeOffers(item.promotions?.promotionalOffers).find(
      (o) => new Date(o.startDate) <= now && now < new Date(o.endDate),
    );
    if (current && !isMystery(item)) {
      findings.push(toFinding(item, new Date(current.startDate), new Date(current.endDate)));
      continue;
    }
    const next = freeOffers(item.promotions?.upcomingPromotionalOffers).find((o) => new Date(o.startDate) > now);
    if (next) upcoming.push(toUpcoming(item, new Date(next.startDate), new Date(next.endDate)));
  }
  return { findings, upcoming };
}

export const epic: Source = {
  id: "epic",
  label: SOURCE_LABEL.epic,
  official: true,
  async collect(ctx) {
    return parseEpic(await getJson(ctx, URL_FREE_GAMES, epicAnswer), ctx.now);
  },
};
