import { z } from "zod";
import { config } from "../../config.ts";
import { SOURCE_LABEL } from "../../format.ts";
import { titleKey } from "../identity.ts";
import type { EpicOffer, FetchContext, Finding, Platform, Source } from "../types.ts";
import { epicOffer, isStandIn } from "./epic.ts";
import { getJson, unexpectedAnswer } from "./http.ts";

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
      appliedRules: z
        .array(z.object({ startDate: date, endDate: date, discountSetting: z.object({ discountPercentage: cents }).nullish() }))
        .nullish(),
    })
    .nullish(),
});
type Offer = z.infer<typeof offer>;

export const egdataAnswer = z.object({ data: z.array(z.unknown()) });
export type EgdataAnswer = z.infer<typeof egdataAnswer>;

function readOffers(answer: EgdataAnswer): Offer[] {
  const read = answer.data.map((entry) => offer.safeParse(entry));
  const offers = read.flatMap((result) => (result.success ? [result.data] : []));
  if (read.length && !offers.length) throw unexpectedAnswer("api.egdata.app", "offers not recognised");
  return offers.filter((o) => !isStandIn(o) && !o.isCodeRedemptionOnly && !o.prePurchase);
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

const cleanTitle = (title: string) => title.trim().replace(/\s*(?:[-:]\s*|\(\s*|for\s+)(?:android|ios)\s*\)?$/i, "");

/** When the full discount that makes it free ends. */
function spanOf(o: Offer): { start: Date | null; end: Date | null } {
  const free = o.price?.appliedRules?.find((rule) => rule.discountSetting?.discountPercentage === 0);
  const read = (text: string | null | undefined) => (text && !Number.isNaN(Date.parse(text)) ? new Date(text) : null);
  return { start: read(o.giveaway?.startDate ?? free?.startDate), end: read(o.giveaway?.endDate ?? free?.endDate) };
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
  const phone = platforms.find((p) => p === "android" || p === "ios");
  if (picked && !phone) return null;
  const order = epicOffer(o.namespace, o.id, phone ?? "windows");
  const title = cleanTitle(o.title);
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

/** The Android and the iPhone edition are two offers, and one game. */
function together(findings: Finding[]): Finding[] {
  const games = new Map<string, Finding>();
  for (const finding of findings) {
    const known = games.get(finding.ref);
    if (!known) games.set(finding.ref, finding);
    else {
      games.set(finding.ref, {
        ...known,
        platforms: [...new Set([...known.platforms, ...finding.platforms])],
        offers: [...(known.offers ?? []), ...(finding.offers ?? [])] satisfies EpicOffer[],
        endsAt: known.endsAt! < finding.endsAt! ? known.endsAt : finding.endsAt,
      });
    }
  }
  return [...games.values()];
}

export function parseEgdata(phones: EgdataAnswer, discounted: EgdataAnswer, now: Date): Finding[] {
  const free = readOffers(discounted).filter((o) => o.price?.price?.discountPrice === 0 && (o.price.price.originalPrice ?? 0) > 0);
  return together([
    ...readOffers(phones).flatMap((o) => toFinding(o, true, now) ?? []),
    ...free.flatMap((o) => toFinding(o, false, now) ?? []),
  ]);
}

export const egdata: Source = {
  id: "egdata",
  label: SOURCE_LABEL.egdata,
  official: false,
  async collect(ctx: FetchContext) {
    const init: RequestInit = { headers: { "x-api-key": config.egdataKey ?? "" }, redirect: "error" };
    const [phones, discounted] = await Promise.all([
      getJson(ctx, PHONES, egdataAnswer, init),
      getJson(ctx, DISCOUNTED, egdataAnswer, init),
    ]);
    return { findings: parseEgdata(phones, discounted, ctx.now), upcoming: [] };
  },
};
