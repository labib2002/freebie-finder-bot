"use client";

import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { PLATFORM_LABEL, placeText, price } from "../format.ts";
import { Barcode } from "./Barcode.tsx";
import { useDeadline } from "./Clock.tsx";
import { HaveCell } from "./Have.tsx";
import { StoreLogo } from "./StoreLogo.tsx";
import type { Item } from "./item.ts";
import { useStanding } from "./Yours.tsx";

type Size = "xl" | "lg" | "md";

const sizes: Record<Size, { title: string; zero: string; was: string; small: string; side: string; top: string; logo: string; bars: number }> = {
  xl: {
    title: "text-2xl sm:text-[28px] leading-[1.1]",
    zero: "text-[104px] max-[350px]:text-[88px] sm:text-[136px] md:text-[104px] lg:text-[136px]",
    was: "text-2xl",
    small: "text-sm",
    side: "px-4 sm:px-5",
    top: "pt-4 sm:pt-5",
    logo: "size-5",
    bars: 44,
  },
  lg: {
    title: "text-xl leading-tight",
    zero: "text-[88px] max-[350px]:text-[76px]",
    was: "text-xl",
    small: "text-[13px]",
    side: "px-4",
    top: "pt-4",
    logo: "size-[18px]",
    bars: 38,
  },
  md: {
    title: "text-[17px] leading-tight",
    zero: "text-[68px]",
    was: "text-lg",
    small: "text-[13px]",
    side: "px-3",
    top: "pt-3",
    logo: "size-[18px]",
    bars: 30,
  },
};

const PLATFORM_SHORT = { ...PLATFORM_LABEL, ios: "iPhone" };

function platformsText(item: Pick<Item, "platforms" | "device">): string {
  const names = item.platforms.map((p) => PLATFORM_SHORT[p]);
  if (names.length === 0) return item.device === "mobile" ? "Phones" : "PC";
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and more` : names.join(", ");
}

const playedOn = (item: Pick<Item, "store" | "via" | "platforms" | "device">): (string | null)[] => {
  if (item.store === "prime") return [item.via ? `Plays on ${item.via}` : "Amazon Games app"];
  if (item.store !== "other") return [platformsText(item)];
  return [placeText(item), item.via ? null : platformsText(item)];
};

/**
 * The line next to the shop's logo: what the game runs on, and how players like it. The dot between the two is a comma for screen readers.
 * Only a shop without a logo of its own is named. A `note` takes the place of the rating, so that a row keeps its height.
 */
export function About({ item, note, row = false }: { item: Item; note?: string | null; row?: boolean }) {
  const fact = note ? (
    <span className="font-semibold text-ink">{note}</span>
  ) : item.rating ? (
    <>
      {item.rating.percent}% liked it<span className={row ? "max-lg:hidden" : ""}> on Steam</span>
    </>
  ) : null;
  const parts: ReactNode[] = [...playedOn(item), fact].filter((part) => part !== null);
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? (
            <>
              <span aria-hidden="true"> · </span>
              <span className="sr-only">, </span>
            </>
          ) : null}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/** The price label. On a card its three parts are rows of the shelf's grid, so they stay level with the labels next to it. */
export function Label({
  item,
  size = "md",
  heading = "h3",
  link = true,
  className = "",
}: {
  item: Item;
  size?: Size;
  heading?: "h1" | "h2" | "h3";
  link?: boolean;
  className?: string;
}) {
  const s = sizes[size];
  const deadline = useDeadline(item.endsAt, item.endsExact);
  const mine = useStanding(item).kind === "here";
  const Heading = heading;
  const card = size !== "xl";
  return (
    <div className={`on-label relative rounded-sm bg-label text-label-ink shadow-[0_1px_0_rgb(0_0_0/0.25)] ${card ? "row-span-3 grid grid-rows-subgrid" : ""} ${className}`}>
      {deadline.urgent && !mine ? (
        <p className={`rounded-t-sm bg-label-urgent py-1.5 font-semibold text-white ${s.side} ${s.small} ${card ? "absolute inset-x-0 bottom-full" : ""}`}>
          {deadline.left === "Ends today" ? "Last day" : `Only ${deadline.left}`}
        </p>
      ) : null}
      <div className={`flex items-start justify-between gap-4 ${s.side} ${s.top}`}>
        <div className="min-w-0">
          <Heading className={`font-bold [overflow-wrap:anywhere] ${s.title}`}>
            {link ? (
              <Link href={`/g/${item.slug}`} className="hover:underline decoration-2 underline-offset-2">
                {item.title}
              </Link>
            ) : (
              item.title
            )}
          </Heading>
          <div className={`mt-1.5 flex items-start gap-1.5 leading-[18px] ${s.small}`}>
            <StoreLogo store={item.store} className={s.logo} />
            <p>
              <About item={item} />
            </p>
          </div>
          {item.genres.length ? <p className={`mt-1 ${s.small}`}>{item.genres.slice(0, 2).join(", ")}</p> : null}
        </div>
        {item.priceCents ? (
          <p className={`shrink-0 text-right leading-none ${s.small}`}>
            <span className="block">Was</span>
            <s className={`condensed mt-1 block decoration-2 ${s.was}`}>{price(item.priceCents)}</s>
          </p>
        ) : (
          <p className={`max-w-24 shrink-0 text-right leading-tight ${s.small}`}>Normal price not known</p>
        )}
      </div>
      <div className={`flex items-end justify-between gap-4 pt-3 ${s.side}`}>
        <div className="shrink-0">
          <p className={s.small}>Free to keep</p>
          <p className={`condensed mt-1.5 leading-[0.78] tracking-[-0.02em] ${s.zero}`}>
            <span className="sr-only">Now </span>
            <span className="align-top text-[0.36em] leading-none">$</span>0.00
          </p>
        </div>
        <div className="mb-0.5 w-[46%] max-w-56">
          <Barcode item={item} height={s.bars} className="w-full" />
        </div>
      </div>
      <div className={`mt-3 flex border-t border-label-ink/25 ${s.small}`}>
        <p className={`min-w-0 flex-1 self-center py-2 leading-snug ${s.side}`}>
          <span className="block font-semibold">{deadline.left}</span>
          {deadline.ended ? null : <span className="block">{deadline.when || "Can end any day"}</span>}
        </p>
        <HaveCell item={item} look="label" />
      </div>
    </div>
  );
}
