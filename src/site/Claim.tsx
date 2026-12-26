"use client";

import type { ReactNode } from "react";
import type { EpicOffer } from "../engine/types.ts";
import { type Link, claimLinks, linkPending, phoneLinks } from "../format.ts";
import { useDeadline } from "./Clock.tsx";
import { useClosed } from "./country.ts";
import type { Item } from "./item.ts";
import { opened } from "./mine.ts";
import { useStanding } from "./Yours.tsx";

export const buttonBase = "inline-flex min-h-11 items-center justify-center gap-1 rounded-sm text-center font-semibold leading-tight";
export const loud = "bg-ink text-page hover:bg-ink/85";
const soft = "border border-ink/25 text-ink hover:border-ink";

const SHORT: Record<EpicOffer["platform"], string> = { windows: "PC", android: "Android", ios: "iPhone" };

type Size = "hero" | "card" | "row";

export const padFor: Record<Size, string> = {
  hero: "min-h-12 px-4 text-base",
  card: "px-3 py-1.5 text-[15px]",
  row: "px-3 text-sm whitespace-nowrap",
};

interface Edition extends Link {
  short: string;
  /** All editions in one order. */
  together: boolean;
}

function split(item: Item): { editions: Edition[]; store: Link | null } {
  const links = claimLinks(item);
  const offers = item.offers ?? [];
  const phones = phoneLinks(item);
  const direct = phones.length ? phones : offers;
  if (!direct.length) return { editions: [{ ...links[0], short: links[0].text, together: false }], store: null };
  return {
    editions: (offers.length ? links.slice(0, -1) : links).map((link, i) => ({
      ...link,
      short: direct[i] ? SHORT[direct[i].platform] : direct.length === 2 ? "Both" : "All",
      together: i >= direct.length,
    })),
    store: offers.length ? links.at(-1)! : null,
  };
}

/** Null when the claim button already leads there. */
export const storePage = (item: Item): Link | null => split(item).store;

export function Shop({ item, link, className, children }: { item: Item; link: Link; className: string; children: ReactNode }) {
  return (
    <a href={link.url} target="_blank" rel="noopener" onClick={() => opened(item)} className={className}>
      {children}
    </a>
  );
}

/** Until the direct link is known, only Epic's app has the game, and a computer has nothing to open. */
function AppClaim({ item, button, waiting, className }: { item: Item; button: string; waiting: string; className: string }) {
  const name = <span className="sr-only">: {item.title}</span>;
  return (
    <div className={className}>
      <div className="hidden phone:contents">
        <Shop item={item} link={{ text: "", url: item.url }} className={button}>
          Get it in the Epic app{name}
        </Shop>
      </div>
      <span className={`${waiting} phone:hidden`}>Direct link coming soon{name}</span>
    </div>
  );
}

/** The claim buttons alone. */
export function Claim({ item, size = "card", className = "" }: { item: Item; size?: Size; className?: string }) {
  const { ended } = useDeadline(item.endsAt, item.endsExact);
  const mine = useStanding(item).kind === "here";
  const main = useClosed(item) || mine ? soft : loud;
  const button = `${buttonBase} ${padFor[size]}`;
  const quiet = `${button} border border-line text-muted ${size === "row" ? "" : "w-full"}`;
  if (ended) {
    return (
      <span className={`${quiet} ${className}`} aria-disabled="true">
        Ended<span className="sr-only">: {item.title} can no longer be claimed</span>
      </span>
    );
  }
  if (linkPending(item)) {
    return <AppClaim item={item} button={size === "row" ? `${button} ${soft}` : `${button} w-full ${main}`} waiting={quiet} className={className} />;
  }
  const { editions } = split(item);
  if (size === "row") {
    const short = editions.length > 1;
    return (
      <div className={`flex gap-2 ${className}`}>
        {editions.map((e) => (
          <Shop key={e.url} item={item} link={e} className={`${button} ${soft}`}>
            {short ? (
              <>
                <span className="sr-only">Claim {item.title}: </span>
                {e.short}
              </>
            ) : (
              <>
                {e.text}
                <span className="sr-only">: {item.title}</span>
              </>
            )}
          </Shop>
        ))}
      </div>
    );
  }
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {editions.map((e) => (
        <Shop
          key={e.url}
          item={item}
          link={e}
          className={`${button} ${e.together ? "basis-full" : "min-w-[8.5rem] flex-1"} ${e.together ? soft : main}`}
        >
          {e.text}
          <span className="sr-only">: {item.title}</span>
        </Shop>
      ))}
    </div>
  );
}

export function TimeLeft({
  item,
  when = true,
  className = "",
}: {
  item: Pick<Item, "endsAt" | "endsExact">;
  when?: boolean;
  className?: string;
}) {
  const deadline = useDeadline(item.endsAt, item.endsExact);
  return (
    <span className={`${deadline.urgent ? "text-urgent font-semibold" : ""} ${className}`}>
      {deadline.left}
      {when && deadline.when && !deadline.ended ? <span className="font-normal text-muted">. {deadline.when}</span> : null}
    </span>
  );
}
