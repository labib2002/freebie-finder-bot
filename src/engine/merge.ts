import { identityKeys, storeLink } from "./identity.ts";
import type { EpicOffer, Finding, Platform, SourceId } from "./types.ts";

export interface Merged extends Omit<Finding, "source" | "ref" | "offers"> {
  offers: EpicOffer[] | null;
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
  gamerpower: 2,
};

/** Groups findings that share any identity key, directly or through a third one. */
export function groupFindings(findings: Finding[]): Finding[][] {
  const groups: { keys: Set<string>; items: Finding[] }[] = [];
  for (const finding of findings) {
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

/** One number per edition, from the source that knows best. */
function editions(ranked: Finding[]): EpicOffer[] | null {
  const all = ranked.flatMap((finding) => finding.offers ?? []);
  const found = EDITIONS.flatMap((platform) => all.find((offer) => offer.platform === platform) ?? []);
  return found.length ? found : null;
}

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
      offers: editions(ranked),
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
