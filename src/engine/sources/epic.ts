import { z } from "zod";
import { SOURCE_LABEL } from "../../format.ts";
import { titleKey } from "../identity.ts";
import type { EpicOffer, FetchContext, Finding, Source, SourceResult, Upcoming } from "../types.ts";
import { getJson } from "./http.ts";

const URL_FREE_GAMES =
  "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US";
const FREE_GAMES_PAGE = "https://store.epicgames.com/en-US/free-games";
const PRODUCT_PAGES = "https://store-content-ipv4.ak.epicgames.com/api/en-US/content/products";

const offer = z.object({
  startDate: z.string(),
  endDate: z.string(),
  discountSetting: z.object({ discountPercentage: z.number() }),
});
const offerGroups = z.array(z.object({ promotionalOffers: z.array(offer) })).nullish();
const slugged = z.array(z.object({ pageSlug: z.string().nullish() })).nullish();

const element = z.object({
  id: z.string(),
  namespace: z.string().nullish(),
  seller: z.object({ name: z.string().nullish() }).nullish(),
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

/** Epic hides holiday games behind an entry of its test shop. That entry can be shown, but never ordered. */
export const isStandIn = (offer: { namespace?: string | null; seller?: { name?: string | null } | null }) =>
  offer.namespace === "d5241c76f178492ea1540fce45616757" || offer.seller?.name === "Epic Dev Test Account";

/** Null unless both parts are safe to put into a link. */
export const epicOffer = (namespace: string | null | undefined, id: string | null | undefined, platform: EpicOffer["platform"]) =>
  namespace && id && /^\w+$/.test(namespace) && /^\w+$/.test(id) ? { namespace, id, platform } : null;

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
  const offer = isStandIn(item) ? null : epicOffer(item.namespace, item.id, "windows");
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
    ...(offer ? { offers: [offer] } : {}),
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

export const epicProduct = z.object({
  productName: z.string().nullish(),
  pages: z
    .array(
      z.object({
        _slug: z.string().nullish(),
        offer: z.object({ namespace: z.string().nullish(), id: z.string().nullish() }).nullish(),
      }),
    )
    .nullish(),
});

/** The edition the title names: "Skull and Bones Deluxe Edition" is the page "deluxe-edition" of "Skull and Bones". */
export function offerOnPage(product: z.infer<typeof epicProduct>, title: string): EpicOffer | null {
  const name = titleKey(product.productName ?? "");
  const wanted = titleKey(title);
  if (!name || (wanted !== name && !wanted.startsWith(`${name}-`))) return null;
  const edition = wanted === name ? "home" : wanted.slice(name.length + 1);
  const page = product.pages?.find(({ _slug }) => _slug === edition);
  return epicOffer(page?.offer?.namespace, page?.offer?.id, "windows");
}

/** Behind a stand-in, the game's own page still knows the number that can be ordered. Without it the store page has to do. */
async function realOffer(ctx: FetchContext, finding: Finding): Promise<Finding> {
  const slug = finding.url.match(/\/p\/([^/?]+)$/)?.[1];
  if (finding.offers || !slug) return finding;
  try {
    const offer = offerOnPage(await getJson(ctx, `${PRODUCT_PAGES}/${slug}`, epicProduct), finding.title);
    return offer ? { ...finding, offers: [offer] } : finding;
  } catch {
    return finding;
  }
}

export const epic: Source = {
  id: "epic",
  label: SOURCE_LABEL.epic,
  official: true,
  async collect(ctx) {
    const { findings, upcoming } = parseEpic(await getJson(ctx, URL_FREE_GAMES, epicAnswer), ctx.now);
    return { findings: await Promise.all(findings.map((finding) => realOffer(ctx, finding))), upcoming };
  },
};
