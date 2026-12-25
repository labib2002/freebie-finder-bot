"use client";

import { placeText } from "../format.ts";
import { useClock } from "./Clock.tsx";
import { ownedDay } from "./days.ts";
import type { Item } from "./item.ts";
import { useMine } from "./mine.ts";
import { type Standing, standing } from "./owned.ts";

type Known = Pick<Item, "game" | "slug" | "startsAt" | "firstSeenAt">;

export function useStanding(item: Known): Standing {
  return standing(useMine(), item);
}

export function stampText(s: Standing, now: number): string | null {
  if (s.kind !== "here") return null;
  return `${s.before ? "Claimed" : "Yours since"} ${ownedDay(s.at, now)}`;
}

const elsewhereText = (s: Extract<Standing, { kind: "elsewhere" }>, now: number) =>
  `You have this on ${placeText({ store: s.owned.store, via: null })} since ${ownedDay(s.at, now)}`;

/** The small line in a compact row. */
export function ownedLine(s: Standing, now: number): string | null {
  return s.kind === "elsewhere" ? elsewhereText(s, now) : stampText(s, now);
}

export function Stamp({ item }: { item: Known }) {
  const { now } = useClock();
  const text = stampText(useStanding(item), now);
  if (!text) return null;
  return (
    <span className="stamp condensed pointer-events-none absolute bottom-3 left-3 rounded-[3px] px-2.5 pt-1.5 pb-1 text-lg leading-none sm:bottom-4 sm:left-4 sm:text-2xl">
      {text}
    </span>
  );
}

/** Under the label, when there is nothing to claim or the game is in another shop. */
export function YoursNote({ item, className = "" }: { item: Known; className?: string }) {
  const { now } = useClock();
  const s = useStanding(item);
  const text =
    s.kind === "here" && s.before
      ? `You already have this one. You claimed it on ${ownedDay(s.at, now)}, so there is nothing to do.`
      : s.kind === "elsewhere"
        ? `${elsewhereText(s, now)}.`
        : null;
  if (!text) return null;
  return <p className={`border-l-4 border-ink pl-3 text-[15px] font-medium leading-snug ${className}`}>{text}</p>;
}
