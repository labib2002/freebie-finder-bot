"use client";

import Link from "next/link";
import { Fragment } from "react";
import { PLATFORM_LABEL, placeText, price } from "../format.ts";
import { Barcode } from "./Barcode.tsx";
import { useDeadline } from "./Clock.tsx";
import type { Item } from "./item.ts";

type Size = "xl" | "lg" | "md";

const sizes: Record<Size, { title: string; zero: string; was: string; small: string; pad: string; bars: number }> = {
  xl: {
    title: "text-2xl sm:text-[28px] leading-[1.1]",
    zero: "text-[104px] sm:text-[136px]",
    was: "text-2xl",
    small: "text-sm",
    pad: "p-4 sm:p-5",
    bars: 44,
  },
  lg: {
    title: "text-xl leading-tight",
    zero: "text-[88px]",
    was: "text-xl",
    small: "text-[13px]",
    pad: "p-4",
    bars: 38,
  },
  md: {
    title: "text-[17px] leading-tight",
    zero: "text-[68px]",
    was: "text-lg",
    small: "text-[13px]",
    pad: "p-3",
    bars: 30,
  },
};

export function platformsText(item: Pick<Item, "platforms" | "device">): string {
  const names = item.platforms.map((p) => PLATFORM_LABEL[p]);
  if (names.length === 0) return item.device === "mobile" ? "Phones" : "PC";
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and more` : names.join(", ");
}

export const ratingText = ({ rating }: Pick<Item, "rating">) => (rating ? `${rating.percent}% liked it on Steam` : null);

/** What kind of game it is and how players liked it, as far as it is known. */
export const aboutParts = (item: Pick<Item, "genres" | "rating">) =>
  [item.genres.slice(0, 2).join(", "), ratingText(item)].filter((part): part is string => Boolean(part));

/** Words joined with a dot that screen readers hear as a comma. */
export function Joined({ parts }: { parts: string[] }) {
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

export function Label({
  item,
  size = "md",
  heading = "h3",
  link = true,
}: {
  item: Item;
  size?: Size;
  heading?: "h1" | "h2" | "h3";
  link?: boolean;
}) {
  const s = sizes[size];
  const deadline = useDeadline(item.endsAt, item.endsExact);
  const Heading = heading;
  const about = aboutParts(item);
  return (
    <div className="on-label overflow-hidden rounded-sm bg-label text-label-ink shadow-[0_1px_0_rgb(0_0_0/0.25)]">
      {deadline.urgent ? (
        <p className={`bg-label-urgent px-3 py-1.5 font-semibold text-white ${s.small}`}>
          {deadline.left === "Ends today" ? "Last day" : `Only ${deadline.left}`}
        </p>
      ) : null}
      <div className={`grid gap-3 ${s.pad}`}>
        <div className="flex items-start justify-between gap-4">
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
            <p className={`mt-1 ${s.small}`}>
              <Joined parts={[placeText(item), platformsText(item)]} />
            </p>
            {about.length ? (
              <p className={`mt-0.5 ${s.small}`}>
                <Joined parts={about} />
              </p>
            ) : null}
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
        <div className="flex items-end justify-between gap-4">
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
        <p className={`flex flex-wrap justify-between gap-x-3 gap-y-0.5 border-t border-label-ink/25 pt-2 ${s.small}`}>
          <span className="font-semibold">{deadline.left}</span>
          {deadline.when && !deadline.ended ? <span>{deadline.when}</span> : null}
        </p>
      </div>
    </div>
  );
}
