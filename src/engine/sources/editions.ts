import type { Finding } from "../types.ts";

/** "Calico (Android)" to "Calico". */
export const withoutPhone = (title: string) => title.trim().replace(/\s*(?:[-:]\s*|\(\s*|for\s+)(?:android|ios)\s*\)?$/i, "");

const sooner = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : (a ?? b));

/** The Android and the iPhone edition are two listings, and one game. */
export function together(findings: Finding[]): Finding[] {
  const games = new Map<string, Finding>();
  for (const finding of findings) {
    const known = games.get(finding.ref);
    if (!known) {
      games.set(finding.ref, finding);
      continue;
    }
    const offers = [...(known.offers ?? []), ...(finding.offers ?? [])];
    const pages = [...(known.pages ?? []), ...(finding.pages ?? [])];
    games.set(finding.ref, {
      ...known,
      platforms: [...new Set([...known.platforms, ...finding.platforms])],
      endsAt: sooner(known.endsAt, finding.endsAt),
      endsExact: known.endsExact || finding.endsExact,
      ...(offers.length ? { offers } : {}),
      ...(pages.length ? { pages } : {}),
    });
  }
  return [...games.values()];
}
