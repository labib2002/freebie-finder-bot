"use client";

import PageLink from "next/link";
import type { ReactNode } from "react";
import type { EpicOffer } from "../engine/types.ts";
import { type Link, claimLinks, claimText, phoneOnly } from "../format.ts";
import { useDeadline } from "./Clock.tsx";
import { HaveButton } from "./Have.tsx";
import { ScanCode } from "./ScanCode.tsx";
import type { Item } from "./item.ts";
import { opened } from "./mine.ts";
import type { Code } from "./qr.ts";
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
  if (offers.length === 0) return { editions: [{ ...links[0], short: links[0].text, together: false }], store: null };
  return {
    editions: links.slice(0, -1).map((link, i) => ({
      ...link,
      short: offers[i] ? SHORT[offers[i].platform] : offers.length === 2 ? "Both" : "All",
      together: i >= offers.length,
    })),
    store: links.at(-1)!,
  };
}

function Shop({ item, link, className, children }: { item: Item; link: Link; className: string; children: ReactNode }) {
  return (
    <a href={link.url} target="_blank" rel="noopener" onClick={() => opened(item)} className={className}>
      {children}
    </a>
  );
}

/** A phone goes straight to the Epic app. A computer gets a code to scan, on the page of the game. */
function PhoneClaim({ item, code, button, className }: { item: Item; code: Code | null; button: string; className: string }) {
  const name = <span className="sr-only">: {item.title}</span>;
  const app = { text: "", url: item.url };
  return (
    <div className={className}>
      <div className="hidden phone:contents">
        <Shop item={item} link={app} className={button}>
          Get it in the Epic app{name}
        </Shop>
      </div>
      {code ? (
        <div className="flex items-center gap-4 rounded-sm border border-line bg-surface p-4 phone:hidden">
          <ScanCode code={code} label={`Code that opens ${item.title} on your phone`} className="size-32 shrink-0" />
          <div className="text-[15px] leading-snug">
            <p className="font-semibold">Scan this with your phone.</p>
            <p>
              Epic gives this game out in its phone app only
              {item.platforms.includes("ios") ? ", and on iPhone only in countries where Epic has a store" : ""}.
            </p>
            <Shop
              item={item}
              link={app}
              className="inline-flex min-h-11 items-center text-sm text-muted underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink"
            >
              Open Epic's app page instead
            </Shop>
          </div>
        </div>
      ) : (
        <PageLink href={`/g/${item.slug}`} className={`${button} phone:hidden`}>
          {claimText(item)}
          {name}
        </PageLink>
      )}
    </div>
  );
}

/** The claim buttons alone. Rows use this. */
export function Claim({ item, size = "card", code = null, className = "" }: { item: Item; size?: Size; code?: Code | null; className?: string }) {
  const { ended } = useDeadline(item.endsAt, item.endsExact);
  const mine = useStanding(item).kind === "here";
  const pad = size === "hero" ? "min-h-12 px-4 text-base" : size === "row" ? "px-3 text-sm whitespace-nowrap" : "px-3 py-1.5 text-[15px]";
  if (ended) {
    return (
      <span className={`${base} ${pad} border border-line text-muted ${size === "row" ? "" : "w-full"} ${className}`} aria-disabled="true">
        Ended<span className="sr-only">: {item.title} can no longer be claimed</span>
      </span>
    );
  }
  if (phoneOnly(item)) {
    const button = size === "row" ? `${base} ${pad} ${soft}` : `${base} ${pad} w-full ${mine ? soft : loud}`;
    return <PhoneClaim item={item} code={code} button={button} className={className} />;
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

function phoneNote(item: Pick<Item, "store" | "device" | "offers" | "platforms">): string | null {
  if (item.store !== "epic" || item.device !== "mobile") return null;
  const editions = item.offers?.map((offer) => offer.platform) ?? [];
  if (editions.length) {
    const parts = ["Phone game. Claim it here, then install it from the Epic Games app."];
    if (editions.includes("ios")) parts.push("Epic does not give out the iPhone edition in every country.");
    if (editions.length > 1) parts.push("If it refuses both, claim Android alone.");
    return parts.join(" ");
  }
  return `Phone game. Look for it in the Epic Games app.${item.platforms.includes("ios") ? " On iPhone only in countries where Epic has a store." : ""}`;
}

/** Buttons, the phone line, "I have it" and the store page. For cards and the game page. */
export function ClaimBlock({
  item,
  size = "card",
  code = null,
  className = "",
}: {
  item: Item;
  size?: "hero" | "card";
  code?: Code | null;
  className?: string;
}) {
  const { store } = split(item);
  const note = phoneNote(item);
  return (
    <div className={className}>
      <Claim item={item} size={size} code={code} />
      {note ? <p className={`mt-2 text-sm leading-snug text-muted ${code ? "hidden phone:block" : ""}`}>{note}</p> : null}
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
