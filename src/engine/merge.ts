import { alike, identityKeys, storeLink, titleKey } from "./identity.ts";
import type { EpicOffer, EpicPage, Finding, Platform, SourceId } from "./types.ts";

export interface Merged extends Omit<Finding, "source" | "ref" | "offers" | "pages"> {
  offers: EpicOffer[] | null;
  pages: EpicPage[] | null;
  keys: string[];
  sources: SourceId[];
  /** The price came from the store, not from an aggregator's estimate. */
  priceOfficial: boolean;
}

const TRUST: Record<SourceId, number> = {
  epic: 0,
  steam: 0,
  gog: 0,
  prime: 0,
  itch: 0,
  egdata: 1,
  lootscraper: 2,
  gamerpower: 3,
};

const onPhones = (finding: Finding) => finding.store === "epic" && finding.device === "mobile";

/** Others shorten or extend the titles of Epic's phone games. There are only a few of them at a time, so that is no reason to list one twice. */
function withEpicTitles(findings: Finding[]): Finding[] {
  const known = findings.filter((finding) => finding.official && onPhones(finding));
  return findings.map((finding) => {
    if (finding.official || !onPhones(finding)) return finding;
    const key = titleKey(finding.title);
    const game = known.find(({ title }) => titleKey(title) === key) ?? known.find(({ title }) => alike(titleKey(title), key));
    return game ? { ...finding, title: game.title } : finding;
  });
}

/** Groups findings that share any identity key, directly or through a third one. */
export function groupFindings(findings: Finding[]): Finding[][] {
  const groups: { keys: Set<string>; items: Finding[] }[] = [];
  for (const finding of withEpicTitles(findings)) {
    const keys = identityKeys(finding);
    const touching = groups.filter((group) => keys.some((key) => group.keys.has(key)));
    const target = touching[0] ?? { keys: new Set<string>(), items: [] };
    if (!touching.length) groups.push(target);
    for (const other of touching.slice(1)) {
      other.keys.forEach((key) => target.keys.add(key));
      target.items.push(...other.items);
      groups.splice(groups.indexOf(other), 1);
    }
    keys.forEach((key) => target.keys.add(key));
    target.items.push(finding);
  }
  return groups.map((group) => group.items);
}

const EDITIONS: EpicOffer["platform"][] = ["windows", "android", "ios"];

/** The first one for each edition, so the best source has to come first. */
export function onePerEdition<T extends EpicOffer | EpicPage>(all: T[]): T[] | null {
  const found = EDITIONS.flatMap((platform) => all.find((one) => one.platform === platform) ?? []);
  return found.length ? found : null;
}

/** A source names the order number at every check. The countries were looked up once, so they are taken over. */
export const sameOffers = (fresh: EpicOffer[], known: EpicOffer[]): EpicOffer[] | null =>
  onePerEdition([...fresh, ...known])?.map((offer) => ({ ...known.find((o) => o.id === offer.id), ...offer })) ?? null;

export function mergeFindings(findings: Finding[]): Merged[] {
  return groupFindings(findings).map((group) => {
    const ranked = [...group].sort((a, b) => TRUST[a.source] - TRUST[b.source]);
    const [best] = ranked;
    const first = <K extends keyof Finding>(field: K) =>
      ranked.find((finding) => finding[field] !== null)?.[field] ?? null;
    const dated = ranked.find((finding) => finding.endsAt && finding.endsExact) ?? ranked.find((finding) => finding.endsAt);
    const linked = ranked.find((finding) => storeLink(finding.url)?.ref) ?? best;
    return {
      title: best.title,
      store: best.store,
      device: best.device,
      platforms: [...new Set(ranked.flatMap((finding) => finding.platforms))] as Platform[],
      url: best.official ? best.url : linked.url,
      offers: onePerEdition(ranked.flatMap((finding) => finding.offers ?? [])),
      pages: onePerEdition(ranked.flatMap((finding) => finding.pages ?? [])),
      official: best.official,
      startsAt: first("startsAt"),
      endsAt: dated?.endsAt ?? null,
      endsExact: dated?.endsExact ?? false,
      priceCents: first("priceCents"),
      priceOfficial: ranked.some((finding) => finding.official && finding.priceCents !== null),
      imageUrl: first("imageUrl"),
      blurb: first("blurb"),
      steamAppId: first("steamAppId"),
      rating: first("rating"),
      via: first("via"),
      keys: [...new Set(ranked.flatMap(identityKeys))],
      sources: [...new Set(ranked.map((finding) => finding.source))],
    };
  });
}
