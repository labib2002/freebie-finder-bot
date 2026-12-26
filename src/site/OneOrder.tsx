"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import type { EpicOffer } from "../engine/types.ts";
import { countryName, epicOrder, price } from "../format.ts";
import { Claim, buttonBase, loud, padFor } from "./Claim.tsx";
import { useClock } from "./Clock.tsx";
import { CountryPick } from "./CountryPick.tsx";
import { useCountry } from "./country.ts";
import type { Item } from "./item.ts";
import { opened, useMine } from "./mine.ts";
import { type Line, companions, gamesIn, goesIn, linesOf } from "./order-lines.ts";

function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-9 shrink-0 items-center rounded-[3px] border-2 p-0.5 ${on ? "justify-end border-ink bg-ink" : "border-ink/50 bg-surface"}`}
    >
      <span className={`h-full w-3 rounded-[1px] ${on ? "bg-page" : "bg-ink/50"}`} />
    </span>
  );
}

function useLines(item: Item, others: Item[]): Line[] {
  const mine = useMine();
  const country = useCountry();
  const { now } = useClock();
  return linesOf(item, others, mine, country, now);
}

/** How many of the others can go into the same order. */
export const useCompanions = (item: Item, others: Item[]): number => companions(useLines(item, others), item);

/** The claim button of an Epic game, with a switch below it that puts the other free Epic games into the same order. */
export function OneOrder({ item, others, size, link }: { item: Item; others: Item[]; size: "hero" | "card"; link: ReactNode }) {
  const lines = useLines(item, others);
  const more = companions(lines, item);
  const country = useCountry();
  const [on, setOn] = useState(false);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const block = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const arrive = () => {
      if (window.location.hash !== "#epic") return;
      setOn(true);
      requestAnimationFrame(() => block.current?.scrollIntoView());
    };
    arrive();
    window.addEventListener("hashchange", arrive);
    return () => window.removeEventListener("hashchange", arrive);
  }, []);

  const ticked = (line: Line) => choices[line.key] ?? goesIn(line);
  const chosen = lines.filter(ticked);
  const games = gamesIn(chosen);
  const button = `${buttonBase} ${padFor[size]} w-full`;
  return (
    <div ref={block} id="epic" className="scroll-mt-6">
      {!on ? (
        <Claim item={item} size={size} />
      ) : games.length ? (
        <a
          href={epicOrder(chosen.map((line) => line.offer))}
          target="_blank"
          rel="noopener"
          onClick={() => opened(...games)}
          className={`${button} ${loud}`}
        >
          {games.length === 1 ? "Claim 1 game" : `Claim ${games.length} games in one order`}
        </a>
      ) : (
        <span aria-disabled="true" className={`${button} border border-line text-muted`}>
          Tick a game first
        </span>
      )}
      <div className="mt-1 flex items-center gap-4">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => setOn(!on)}
          className={`flex min-h-11 items-center gap-2.5 text-left text-sm leading-snug ${on ? "" : "text-muted hover:text-ink"}`}
        >
          <Switch on={on} />
          Add {more} more free Epic {more === 1 ? "game" : "games"}
        </button>
        {link}
      </div>
      {on ? (
        <fieldset className="mb-2 border-t border-line">
          <legend className="sr-only">Games in the order</legend>
          <ul>
            {lines.map((line) => (
              <Choice
                key={line.key}
                line={line}
                country={country}
                on={ticked(line)}
                choose={(yes) => setChoices({ ...choices, [line.key]: yes })}
              />
            ))}
          </ul>
          <p className="mt-2.5 text-sm leading-relaxed text-muted">
            Epic refuses the whole order for one game you already own, so untick those. Your Epic account is from <CountryPick />
          </p>
        </fieldset>
      ) : null}
    </div>
  );
}

const EDITION: Record<EpicOffer["platform"], string | null> = { windows: null, android: "Android", ios: "iPhone, not in every country" };

function Choice({ line, country, on, choose }: { line: Line; country: string | null; on: boolean; choose: (on: boolean) => void }) {
  const { item, offer, mine, closed } = line;
  const remarks = [EDITION[offer.platform], mine ? "You have it" : null, closed && country ? `Not available in ${countryName(country)}` : null];
  const remark = remarks.filter(Boolean).join(". ");
  return (
    <li className="border-b border-line">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 text-[15px]">
        <input type="checkbox" checked={on} onChange={(event) => choose(event.target.checked)} className="size-5 shrink-0 accent-ink" />
        <span className={`min-w-0 flex-1 leading-snug ${on ? "" : "text-muted"}`}>
          <span className="block font-medium [overflow-wrap:anywhere]">{item.title}</span>
          {remark ? <span className="block text-sm text-muted">{remark}</span> : null}
        </span>
        {item.priceCents ? (
          <s className="shrink-0 text-sm text-muted">
            <span className="sr-only">Normally </span>
            {price(item.priceCents)}
          </s>
        ) : null}
      </label>
    </li>
  );
}
