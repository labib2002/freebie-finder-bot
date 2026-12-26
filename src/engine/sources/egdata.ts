import { z } from "zod";
import { config } from "../../config.ts";
import { SOURCE_LABEL } from "../../format.ts";
import { alike, titleKey } from "../identity.ts";
import type { AskCountries, AskOrder, OrderQuestion } from "../orders.ts";
import type { EpicOffer, FetchContext, Finding, Platform, Source } from "../types.ts";
import { together, withoutPhone } from "./editions.ts";
import { epicOffer, isStandIn } from "./epic.ts";
import { HttpError, getJson, unexpectedAnswer } from "./http.ts";

const API = "https://api.egdata.app/v1";
const PLACE = "country=US&locale=en-US";
/** The games Epic hands out for phones each week. */
const PHONES = `${API}/free-games/mobile?${PLACE}`;
/** Everything on Epic that a full discount makes free, also when its developer decided that alone. */
const DISCOUNTED = `${API}/search?onSale=true&priceMin=0&priceMax=0&offerType=BASE_GAME&sortBy=priceUpdatedAt&sortDir=desc&fields=full&limit=100&${PLACE}`;

const date = z.string().nullish();
const cents = z.number().nullish();

const offer = z.object({
  id: z.string(),
  namespace: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  isCodeRedemptionOnly: z.boolean().nullish(),
  prePurchase: z.boolean().nullish(),
  seller: z.object({ name: z.string().nullish() }).nullish(),
  keyImages: z.array(z.object({ type: z.string(), url: z.string() })).nullish(),
  tags: z.array(z.object({ id: z.coerce.string(), name: z.string().nullish() }).nullish()).nullish(),
  productSlug: z.string().nullish(),
  offerMappings: z.array(z.object({ pageSlug: z.string().nullish() })).nullish(),
  giveaway: z.object({ startDate: date, endDate: date }).nullish(),
  price: z
    .object({
      price: z.object({ originalPrice: cents, discountPrice: cents }).nullish(),
      updatedAt: date,
      appliedRules: z
        .array(z.object({ startDate: date, endDate: date, discountSetting: z.object({ discountPercentage: cents }).nullish() }))
        .nullish(),
    })
    .nullish(),
});
type Offer = z.infer<typeof offer>;

export const egdataAnswer = z.object({ data: z.array(z.unknown()) });
export type EgdataAnswer = z.infer<typeof egdataAnswer>;
export const egdataOffer = z.object({ data: offer });
const egdataPage = z.object({ data: z.object({ id: z.string() }) });
export const egdataRegions = z.object({
  data: z.record(z.string(), z.object({ countries: z.array(z.string()) })).refine((regions) => Object.keys(regions).length > 0, "no regions"),
});
export const egdataPrices = z.object({ data: z.record(z.string(), z.unknown()) });

const canBeOrdered = (o: Offer) => !isStandIn(o) && !o.isCodeRedemptionOnly && !o.prePurchase;

function readOffers(answer: EgdataAnswer): Offer[] {
  const read = answer.data.map((entry) => offer.safeParse(entry));
  const offers = read.flatMap((result) => (result.success ? [result.data] : []));
  if (read.length && !offers.length) throw unexpectedAnswer("api.egdata.app", "offers not recognised");
  return offers.filter(canBeOrdered);
}

const TAG_PLATFORMS: Record<string, Platform> = {
  "9547": "windows",
  "10719": "mac",
  "39070": "ios",
  "39071": "android",
  Windows: "windows",
  "Mac OS": "mac",
  iOS: "ios",
  Android: "android",
};

const platformsOf = (o: Offer): Platform[] => [
  ...new Set((o.tags ?? []).flatMap((tag) => (tag && (TAG_PLATFORMS[tag.id] ?? TAG_PLATFORMS[tag.name ?? ""])) || [])),
];

const phoneOf = (platforms: Platform[]) => platforms.find((p) => p === "android" || p === "ios");

const readDate = (text: string | null | undefined) => (text && !Number.isNaN(Date.parse(text)) ? new Date(text) : null);

/** When the full discount that makes it free starts and ends. egdata's own dates say when it noticed. */
function spanOf(o: Offer): { start: Date | null; end: Date | null } {
  const free = o.price?.appliedRules?.find((rule) => rule.discountSetting?.discountPercentage === 0);
  return { start: readDate(free?.startDate ?? o.giveaway?.startDate), end: readDate(free?.endDate ?? o.giveaway?.endDate) };
}

function pageOf(o: Offer, phone: boolean): string {
  const slug = [...(o.offerMappings ?? []).map((mapping) => mapping.pageSlug), o.productSlug?.replace(/\/home$/, "")].find(
    (s) => s && s !== "[]",
  );
  return slug ? `https://store.epicgames.com/en-US/p/${slug}` : `https://store.epicgames.com/en-US/${phone ? "mobile" : "free-games"}`;
}

const IMAGES = ["OfferImageWide", "DieselStoreFrontWide", "DieselGameBoxWide", "Thumbnail"];

function toFinding(o: Offer, picked: boolean, now: Date): Finding | null {
  const { start, end } = spanOf(o);
  if (!end || end <= now || (start && start > now)) return null;
  const platforms = platformsOf(o);
  const phone = phoneOf(platforms);
  if (picked && !phone) return null;
  const order = epicOffer(o.namespace, o.id, phone ?? "windows");
  const title = withoutPhone(o.title);
  const price = o.price?.price?.originalPrice ?? 0;
  const description = o.description?.trim();
  return {
    source: "egdata",
    ref: `${o.namespace}:${phone ? "mobile" : "pc"}:${titleKey(title)}`,
    title,
    store: "epic",
    device: phone ? "mobile" : "pc",
    platforms: phone ? [phone] : platforms.length ? platforms : ["windows"],
    url: pageOf(o, Boolean(phone)),
    official: picked,
    startsAt: start,
    endsAt: end,
    endsExact: true,
    priceCents: price > 0 ? price : null,
    imageUrl: IMAGES.map((type) => o.keyImages?.find((image) => image.type === type)?.url).find(Boolean) ?? null,
    blurb: description && description !== o.title.trim() ? description : null,
    steamAppId: null,
    rating: null,
    via: null,
    ...(order ? { offers: [order] } : {}),
  };
}

export function parseEgdata(phones: EgdataAnswer, discounted: EgdataAnswer, now: Date): Finding[] {
  const free = readOffers(discounted).filter((o) => o.price?.price?.discountPrice === 0 && (o.price.price.originalPrice ?? 0) > 0);
  return together([
    ...readOffers(phones).flatMap((o) => toFinding(o, true, now) ?? []),
    ...free.flatMap((o) => toFinding(o, false, now) ?? []),
  ]);
}

/** The order number of an offer, if it is this edition of this game and nothing says that it costs money. */
export function orderFor(o: Offer, { platform, title, freeSince }: OrderQuestion): EpicOffer | null {
  const [wanted, sold] = [titleKey(title), titleKey(withoutPhone(o.title))];
  const platforms = platformsOf(o);
  // A phone edition has a page of its own. A page for computers can belong to another edition of the game.
  const same = platform === "windows" ? wanted === sold && !phoneOf(platforms) : alike(wanted, sold) && platforms.includes(platform);
  if (!same || !canBeOrdered(o)) return null;
  const asOf = readDate(o.price?.updatedAt);
  const costs = (o.price?.price?.discountPrice ?? 0) > 0 && asOf !== null && asOf > freeSince;
  return costs ? null : epicOffer(o.namespace, o.id, platform);
}

/** Never follows a redirect, so the key goes nowhere else. */
const access = (): RequestInit => ({ headers: { "x-api-key": config.egdataKey ?? "" }, redirect: "error" });

export const askOrder: AskOrder = async (ctx, question) => {
  try {
    const page = await getJson(ctx, `${API}/offer-by-slug/${encodeURIComponent(question.slug)}`, egdataPage, access());
    const answer = await getJson(ctx, `${API}/offers/${encodeURIComponent(page.data.id)}?${PLACE}`, egdataOffer, access());
    return orderFor(answer.data, question);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
};

/** Epic sets one price for each region. A region without one does not have the game. */
export function countriesWithout(regions: z.infer<typeof egdataRegions>["data"], prices: z.infer<typeof egdataPrices>["data"]): string[] | null {
  const all = Object.entries(regions);
  const without = all.filter(([region]) => !prices[region]);
  // With most of the world missing, the prices are still being read.
  if (without.length > all.length / 2) return null;
  return without.flatMap(([, { countries }]) => countries).sort();
}

/** Reads the regions once, and the prices of each game. */
export function countryReader(): AskCountries {
  let regions: Promise<z.infer<typeof egdataRegions>> | null = null;
  return async (ctx, offerId) => {
    regions ??= getJson(ctx, `${API}/regions`, egdataRegions, access());
    const { data } = await regions;
    try {
      const prices = await getJson(ctx, `${API}/offers/${encodeURIComponent(offerId)}/regional-price`, egdataPrices, access());
      return countriesWithout(data, prices.data);
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  };
}

export const egdata: Source = {
  id: "egdata",
  label: SOURCE_LABEL.egdata,
  official: false,
  async collect(ctx: FetchContext) {
    const [phones, discounted] = await Promise.all([
      getJson(ctx, PHONES, egdataAnswer, access()),
      getJson(ctx, DISCOUNTED, egdataAnswer, access()),
    ]);
    return { findings: parseEgdata(phones, discounted, ctx.now), upcoming: [] };
  },
};
