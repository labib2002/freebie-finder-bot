"use client";

import { useState } from "react";
import type { EpicOffer } from "../engine/types.ts";
import { epicOrder, orderedEdition, price } from "../format.ts";
import { useClock } from "./Clock.tsx";
import type { Item } from "./item.ts";
import { opened, useMine } from "./mine.ts";
import { standing } from "./owned.ts";

const EDITION: Record<EpicOffer["platform"], string> = { windows: "PC", android: "Android", ios: "iPhone" };

interface Line {
  key: string;
  item: Item;
  offer: EpicOffer;
  mine: boolean;
}

const orderable = (item: Item) =>
  item.store === "epic" && (orderedEdition(item.offers) !== null || Boolean(item.offers?.some((o) => o.platform === "ios")));

/** Every Epic game on the page in one checkout, printed like a till receipt. */
export function EpicOrder({ items }: { items: Item[] }) {
  const mine = useMine();
  const { now } = useClock();
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [listed, setListed] = useState(false);
  const games = items.filter((item) => orderable(item) && (item.endsAt === null || item.endsAt > now));
  if (games.length < 2) return null;

  const lines: Line[] = games.flatMap((item) =>
    (item.offers ?? []).map((offer) => ({
      key: `${item.slug} ${offer.namespace} ${offer.id}`,
      item,
      offer,
      mine: standing(mine, item).kind === "here",
    })),
  );
  const ticked = (line: Line) => choices[line.key] ?? (line.offer.platform !== "ios" && !line.mine);
  const chosen = lines.filter(ticked);
  const chosenGames = [...new Set(chosen.map((line) => line.item))];
  const was = chosenGames.reduce((sum, item) => sum + (item.priceCents ?? 0), 0);
  const n = chosen.length;

  return (
    <section id="epic" aria-labelledby="order" className="max-w-xl scroll-mt-6 lg:max-w-none">
      <div className="receipt">
        <div className="receipt-edge receipt-edge-top" aria-hidden="true" />
        <div className="bg-surface px-4 pt-4 pb-5 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-x-6">
          <div>
            <h2 id="order" className="condensed text-center text-[32px] leading-[0.95] sm:text-[40px] lg:text-left">
              All Epic games in one order
            </h2>
            <p className="mt-1.5 text-center text-sm text-muted lg:text-left">{games.length} games, one checkout at Epic</p>
            <button
              type="button"
              aria-expanded={listed}
              aria-controls="order-games"
              onClick={() => setListed(!listed)}
              className="mx-auto flex min-h-11 items-center px-3 text-[15px] font-semibold underline decoration-line decoration-2 underline-offset-4 sm:hidden"
            >
              {listed ? "Hide the games" : "Choose the games"}
            </button>
            <fieldset
              id="order-games"
              className={`${listed ? "" : "hidden sm:block"} border-t-2 border-dashed border-ink/30 py-1 sm:mt-4 lg:mt-2 lg:border-t-0 lg:py-0`}
            >
              <legend className="sr-only">Games in the order</legend>
              <ul className="lg:grid lg:grid-cols-2 lg:gap-x-8">
                {lines.map((line) => (
                  <Choice key={line.key} line={line} on={ticked(line)} choose={(on) => setChoices({ ...choices, [line.key]: on })} />
                ))}
              </ul>
            </fieldset>
          </div>
          <div className="border-t-2 border-dashed border-ink/30 pt-3 lg:border-t-0 lg:border-l-2 lg:pt-0 lg:pl-6">
            <div className="flex items-baseline justify-between gap-4">
              <p className="font-semibold">
                Total
                <span className="ml-2 font-normal text-muted">
                  {n} {n === 1 ? "game" : "games"}
                </span>
              </p>
              <p className="condensed text-[44px] leading-none">
                <span className="align-top text-[0.45em] leading-none">$</span>0.00
              </p>
            </div>
            <p className="mb-4 min-h-5 text-right text-sm text-muted">{was ? `Normally ${price(was)}` : ""}</p>
            {n > 0 ? (
              <a
                href={epicOrder(chosen.map((line) => line.offer))}
                target="_blank"
                rel="noopener"
                onClick={() => opened(...chosenGames)}
                className="flex min-h-12 w-full items-center justify-center rounded-sm bg-ink px-4 text-center text-base font-semibold text-page hover:bg-ink/85"
              >
                Open one order with {n} {n === 1 ? "game" : "games"}
              </a>
            ) : (
              <span
                aria-disabled="true"
                className="flex min-h-12 w-full items-center justify-center rounded-sm border-2 border-dashed border-ink/30 px-4 text-base font-semibold text-muted"
              >
                Tick a game first
              </span>
            )}
            <p className="mt-3 text-sm leading-snug text-muted">
              Sign in to Epic first. Check that the total says 0 before you confirm. Untick games you already own, because
              Epic refuses the whole order for one of them.
            </p>
          </div>
        </div>
        <div className="receipt-edge" aria-hidden="true" />
      </div>
    </section>
  );
}

function Choice({ line, on, choose }: { line: Line; on: boolean; choose: (on: boolean) => void }) {
  return (
    <li className="border-b border-dotted border-ink/20 max-lg:last:border-b-0">
      <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
        <input type="checkbox" checked={on} onChange={(event) => choose(event.target.checked)} className="size-5 shrink-0 accent-ink" />
        <span className="min-w-0 flex-1">
          <span className={`block font-semibold leading-snug [overflow-wrap:anywhere] ${on ? "" : "text-muted"}`}>{line.item.title}</span>
          <span className="block text-sm leading-snug text-muted">
            {EDITION[line.offer.platform]}
            {line.offer.platform === "ios" ? ", not in every country" : ""}
            {line.mine ? ". You have it" : ""}
          </span>
        </span>
        <span className="shrink-0 text-right leading-tight">
          {line.item.priceCents ? (
            <s className="block text-xs text-muted">
              <span className="sr-only">Normally </span>
              {price(line.item.priceCents)}
            </s>
          ) : null}
          <span className="condensed text-lg">$0.00</span>
        </span>
      </label>
    </li>
  );
}
