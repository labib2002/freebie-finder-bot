import type { Device, Span, Store } from "../engine/types.ts";
import { STORE_LABEL } from "../format.ts";

/** A time a game was free. Days from other people's records have no page of ours. */
export interface Time {
  from: string;
  to: string | null;
  slug: string | null;
  /** Only when it was not in this shop, or not for this device. */
  place: string | null;
}

const DEVICE: Record<Device, string> = { pc: "for PC", mobile: "for phones", console: "for consoles" };

export function otherPlace(here: { store: Store; device: Device }, there: Pick<Span, "store" | "device">): string | null {
  const shop = there.store && there.store !== here.store ? (there.store === "other" ? "in another shop" : `on ${STORE_LABEL[there.store]}`) : null;
  const device = there.device && there.device !== here.device ? DEVICE[there.device] : null;
  return [shop, device].filter(Boolean).join(" ") || null;
}

const same = (a: Time, b: Time) => a.place === b.place && a.from <= (b.to ?? b.from) && b.from <= (a.to ?? a.from);

/** Newest first. Where both know of a giveaway, ours counts, because it has a page. */
export const timesFree = (ours: Time[], theirs: Time[]): Time[] =>
  [...ours, ...theirs.filter((time) => !ours.some((known) => same(known, time)))].sort((a, b) => b.from.localeCompare(a.from));
