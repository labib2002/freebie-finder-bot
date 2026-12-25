import type { FetchContext } from "../types.ts";
import { send } from "./http.ts";

const MAX_HOPS = 4;
const TRACKING = /^(utm_.*|epic_affiliate|epic_gameid|ref|partner)$/i;

const onGamerpower = (url: URL) => url.hostname === "gamerpower.com" || url.hostname.endsWith(".gamerpower.com");

export function withoutTracking(url: URL): string {
  const clean = new URL(url);
  for (const key of [...clean.searchParams.keys()]) if (TRACKING.test(key)) clean.searchParams.delete(key);
  return clean.toString();
}

/** The store page behind a GamerPower link, found by following its redirects by hand. Null on any failure. */
export async function resolveLink(ctx: FetchContext, url: string): Promise<string | null> {
  try {
    let current = new URL(url);
    for (let hop = 0; hop < MAX_HOPS && onGamerpower(current); hop++) {
      const response = await send(ctx, current.toString(), { redirect: "manual" });
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) return null;
      current = new URL(location, current);
    }
    return onGamerpower(current) ? null : withoutTracking(current);
  } catch {
    return null;
  }
}
