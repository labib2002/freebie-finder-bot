"use client";

import { linkPending, phoneLinks } from "../format.ts";
import { Claim, Shop, storePage } from "./Claim.tsx";
import { CountryNote } from "./CountryPick.tsx";
import { HaveButton } from "./Have.tsx";
import { OneOrder } from "./OneOrder.tsx";
import type { Item } from "./item.ts";

function phoneNote(item: Pick<Item, "store" | "device" | "offers" | "pages">): string | null {
  if (item.store !== "epic" || item.device !== "mobile") return null;
  if (linkPending(item)) return "Phone game. The Epic Games app already has it. The direct link appears here by itself, usually within half an hour.";
  if (item.offers?.length) {
    const parts = ["Phone game. Claim it here, then install it from the Epic Games app."];
    if (phoneLinks(item).some((phone) => phone.platform === "ios")) parts.push("Epic does not give out the iPhone edition in every country.");
    if (item.offers.length > 1) parts.push("If it refuses both, claim Android alone.");
    return parts.join(" ");
  }
  return "Phone game. Press Get on Epic's page, here or on your phone. You install it from the Epic Games app.";
}

/** Buttons, the phone line, "I have it" and the store page. For cards and the game page. `others` are the Epic games that can join the order. */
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
  const store = storePage(item);
  const note = phoneNote(item);
  return (
    <div className={className}>
      <CountryNote item={item} className="mb-3" />
      {others.length ? <OneOrder item={item} others={others} size={size} /> : <Claim item={item} size={size} />}
      {note ? <p className="mt-2 text-sm leading-snug text-muted">{note}</p> : null}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
        <HaveButton item={item} />
        {store ? (
          <Shop
            item={item}
            link={store}
            className="inline-flex min-h-11 items-center text-sm text-muted underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink"
          >
            {store.text}
            <span className="sr-only"> of {item.title}</span>
          </Shop>
        ) : null}
      </div>
    </div>
  );
}
