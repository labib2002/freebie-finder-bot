"use client";

import { linkPending, phoneLinks } from "../format.ts";
import { Claim, Shop, storePage } from "./Claim.tsx";
import { CountryNote } from "./CountryPick.tsx";
import { OneOrder, useCompanions } from "./OneOrder.tsx";
import type { Item } from "./item.ts";
import { YoursNote } from "./Yours.tsx";

function phoneNote(item: Pick<Item, "store" | "device" | "offers" | "pages">, brief: boolean): string | null {
  if (item.store !== "epic" || item.device !== "mobile") return null;
  if (linkPending(item)) return "Phone game. The Epic Games app already has it. The direct link appears here by itself, usually within half an hour.";
  if (item.offers?.length) {
    const parts = ["Phone game. Claim it here, then install it from the Epic Games app."];
    if (brief) return parts[0];
    if (phoneLinks(item).some((phone) => phone.platform === "ios")) parts.push("Epic does not give out the iPhone edition in every country.");
    if (item.offers.length > 1) parts.push("If it refuses both, claim Android alone.");
    return parts.join(" ");
  }
  return "Phone game. Press Get on Epic's page, here or on your phone. You install it from the Epic Games app.";
}

/** Everything below a price label. `others` are the Epic games that can join the order. */
export function ClaimBlock({
  item,
  size = "card",
  others = [],
  className = "",
}: {
  item: Item;
  size?: "hero" | "card";
  others?: Item[];
  className?: string;
}) {
  const together = useCompanions(item, others) > 0;
  const store = storePage(item);
  const note = phoneNote(item, size === "card");
  const inline = Boolean(note) && !together;
  const link = store ? (
    <Shop
      item={item}
      link={store}
      className={`text-sm text-muted underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink ${inline ? "" : "ml-auto inline-flex min-h-11 shrink-0 items-center"}`}
    >
      {store.text}
      <span className="sr-only"> of {item.title}</span>
    </Shop>
  ) : null;
  // On a card the notes come last, so that the buttons of a whole row stay level.
  const notes = (space: string) => (
    <>
      <YoursNote item={item} className={space} />
      <CountryNote item={item} className={space} />
    </>
  );
  return (
    <div className={className}>
      {size === "hero" ? notes("mb-3") : null}
      {together ? (
        <OneOrder item={item} others={others} size={size} link={link} />
      ) : (
        <>
          <Claim item={item} size={size} />
          {link && !inline ? <div className="mt-1 flex">{link}</div> : null}
        </>
      )}
      {size === "card" ? notes("mt-3") : null}
      {note ? (
        <p className="mt-2.5 text-sm leading-snug text-muted">
          {note} {inline ? link : null}
        </p>
      ) : null}
    </div>
  );
}
