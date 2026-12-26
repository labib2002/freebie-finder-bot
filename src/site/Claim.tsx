"use client";

import type { ReactNode } from "react";
import type { EpicOffer } from "../engine/types.ts";
import { type Link, claimLinks, linkPending, onStore, phoneLinks } from "../format.ts";
import { useDeadline } from "./Clock.tsx";
import { HaveCell } from "./Have.tsx";
import { useClosed } from "./country.ts";
import type { Item } from "./item.ts";
import { opened } from "./mine.ts";
import { useStanding } from "./Yours.tsx";

export const buttonBase = "inline-flex min-h-11 items-center justify-center gap-1 rounded-sm text-center font-semibold leading-tight";
export const loud = "bg-ink text-page hover:bg-ink/85";
const soft = "border border-ink/25 text-ink hover:border-ink";

const SHORT: Record<EpicOffer["platform"], string> = { windows: "PC", android: "Android", ios: "iPhone" };

type Size = "hero" | "card";

export const padFor: Record<Size, string> = {
  hero: "min-h-12 px-4 text-base",
  card: "px-3 py-1.5 text-[15px]",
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

/** The claim buttons of a card or a game page. */
export function Claim({ item, size = "card" }: { item: Item; size?: Size }) {
  const { ended } = useDeadline(item.endsAt, item.endsExact);
  const mine = useStanding(item).kind === "here";
  const main = useClosed(item) || mine ? soft : loud;
  const button = `${buttonBase} ${padFor[size]}`;
  const quiet = `${button} w-full border border-line text-muted`;
  const name = <span className="sr-only">: {item.title}</span>;
  if (ended) {
    return (
      <span className={quiet} aria-disabled="true">
        Ended<span className="sr-only">: {item.title} can no longer be claimed</span>
      </span>
    );
  }
  // Until the direct link is known, only Epic's app has the game, and a computer has nothing to open.
  if (linkPending(item)) {
    return (
      <div>
        <div className="hidden phone:contents">
          <Shop item={item} link={{ text: "", url: item.url }} className={`${button} w-full ${main}`}>
            Get it in the Epic app{name}
          </Shop>
        </div>
        <span className={`${quiet} phone:hidden`}>Direct link coming soon{name}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {split(item).editions.map((e) => (
        <Shop
          key={e.url}
          item={item}
          link={e}
          className={`${button} ${e.together ? "basis-full" : "min-w-[8.5rem] flex-1"} ${e.together ? soft : main}`}
        >
          {e.text}
          {name}
        </Shop>
      ))}
    </div>
  );
}

const CELL =
  "relative -ml-px inline-flex min-h-11 min-w-18 items-center justify-center border border-ink/25 px-3 text-sm font-semibold whitespace-nowrap first:ml-0 first:rounded-l-sm md:min-w-22";
const PRESS = "hover:z-1 hover:border-ink focus-visible:z-1";

/** The claim buttons of a compact row, joined with "I have it". The row's logo already says which shop. */
export function RowClaim({ item, className = "" }: { item: Item; className?: string }) {
  const { ended } = useDeadline(item.endsAt, item.endsExact);
  const { editions } = split(item);
  const pending = linkPending(item);
  return (
    <div className={`flex flex-wrap justify-end ${className}`}>
      {ended ? (
        <span className={`${CELL} text-muted`} aria-disabled="true">
          Ended<span className="sr-only">: {item.title} can no longer be claimed</span>
        </span>
      ) : pending ? (
        <span className="contents">
          <Shop item={item} link={{ text: "", url: item.url }} className={`${CELL} ${PRESS} not-phone:hidden`}>
            Get it in the app<span className="sr-only">: {item.title}</span>
          </Shop>
          <span className={`${CELL} rounded-l-sm text-muted phone:hidden`}>
            Link coming soon<span className="sr-only">: {item.title}</span>
          </span>
        </span>
      ) : editions.length === 1 ? (
        <Shop item={item} link={editions[0]} className={`${CELL} ${PRESS}`}>
          {item.via && item.store === "other" ? "Get key" : "Claim"}
          <span className="sr-only">
            {" "}
            {item.title}
            {onStore(item.store)}
          </span>
        </Shop>
      ) : (
        editions.map((e) => (
          <Shop key={e.url} item={item} link={e} className={`${CELL} ${PRESS} min-w-0! max-md:px-2`}>
            <span className="sr-only">Claim {item.title}: </span>
            {e.short}
          </Shop>
        ))
      )}
      <HaveCell item={item} look="row" />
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
