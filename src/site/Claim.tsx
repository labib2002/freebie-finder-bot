"use client";

import type { ReactNode } from "react";
import type { EpicOffer } from "../engine/types.ts";
import { type Link, claimLinks, linkPending, phoneLinks } from "../format.ts";
import { useDeadline } from "./Clock.tsx";
import { HaveButton } from "./Have.tsx";
import type { Item } from "./item.ts";
import { opened } from "./mine.ts";
import { useStanding } from "./Yours.tsx";

const base = "inline-flex min-h-11 items-center justify-center gap-1 rounded-sm text-center font-semibold leading-tight";
const loud = "bg-ink text-page hover:bg-ink/85";
const soft = "border border-ink/25 text-ink hover:border-ink";

const SHORT: Record<EpicOffer["platform"], string> = { windows: "PC", android: "Android", ios: "iPhone" };

type Size = "hero" | "card" | "row";

interface Edition extends Link {
  short: string;
  /** All editions in one order. */
  together: boolean;
}

function split(item: Item): { editions: Edition[]; store: Link | null } {
  const links = claimLinks(item);
  const offers = item.offers ?? [];
  const direct = offers.length ? offers : phoneLinks(item);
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

function Shop({ item, link, className, children }: { item: Item; link: Link; className: string; children: ReactNode }) {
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

/** The claim buttons alone. Rows use this. */
export function Claim({ item, size = "card", className = "" }: { item: Item; size?: Size; className?: string }) {
  const { ended } = useDeadline(item.endsAt, item.endsExact);
  const mine = useStanding(item).kind === "here";
  const pad = size === "hero" ? "min-h-12 px-4 text-base" : size === "row" ? "px-3 text-sm whitespace-nowrap" : "px-3 py-1.5 text-[15px]";
  const quiet = `${base} ${pad} border border-line text-muted ${size === "row" ? "" : "w-full"}`;
  if (ended) {
    return (
      <span className={`${quiet} ${className}`} aria-disabled="true">
        Ended<span className="sr-only">: {item.title} can no longer be claimed</span>
      </span>
    );
  }
  if (linkPending(item)) {
    const button = size === "row" ? `${base} ${pad} ${soft}` : `${base} ${pad} w-full ${mine ? soft : loud}`;
    return <AppClaim item={item} button={button} waiting={quiet} className={className} />;
  }
  const { editions } = split(item);
  if (size === "row") {
    const short = editions.length > 1;
    return (
      <div className={`flex gap-2 ${className}`}>
        {editions.map((e) => (
          <Shop key={e.url} item={item} link={e} className={`${base} ${pad} ${soft}`}>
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
          className={`${base} ${pad} ${e.together ? "basis-full" : "min-w-[8.5rem] flex-1"} ${mine || e.together ? soft : loud}`}
        >
          {e.text}
          <span className="sr-only">: {item.title}</span>
        </Shop>
      ))}
    </div>
  );
}

function phoneNote(item: Pick<Item, "store" | "device" | "offers" | "pages">): string | null {
  if (item.store !== "epic" || item.device !== "mobile") return null;
  if (linkPending(item)) return "Phone game. The Epic Games app already has it. The direct link appears here by itself, usually by the next morning.";
  const editions = item.offers?.map((offer) => offer.platform) ?? [];
  if (editions.length) {
    const parts = ["Phone game. Claim it here, then install it from the Epic Games app."];
    if (editions.includes("ios")) parts.push("Epic does not give out the iPhone edition in every country.");
    if (editions.length > 1) parts.push("If it refuses both, claim Android alone.");
    return parts.join(" ");
  }
  return "Phone game. Press Get on Epic's page, here or on your phone. You install it from the Epic Games app.";
}

/** Buttons, the phone line, "I have it" and the store page. For cards and the game page. */
export function ClaimBlock({
  item,
  size = "card",
  className = "",
}: {
  item: Item;
  size?: "hero" | "card";
  className?: string;
}) {
  const { store } = split(item);
  const note = phoneNote(item);
  return (
    <div className={className}>
      <Claim item={item} size={size} />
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
