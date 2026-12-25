"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { STORES, type Store } from "../engine/types.ts";
import { STORE_LABEL, placeText, price } from "../format.ts";
import { Artwork } from "./Artwork.tsx";
import { Barcode } from "./Barcode.tsx";
import { Claim, TimeLeft } from "./Claim.tsx";
import { Label } from "./Label.tsx";
import type { Item } from "./item.ts";

const SORTS = { best: "Best first", ending: "Ending soon", newest: "Newest" } as const;
type Sort = keyof typeof SORTS;
const SMALL_PREVIEW = 8;

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("freebie:address", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("freebie:address", listener);
  };
}

function useAddress(stores: Store[]) {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  const params = new URLSearchParams(search);
  const wanted = params.get("store") as Store | null;
  const store = wanted && stores.includes(wanted) ? wanted : null;
  const sortParam = params.get("sort");
  const sort: Sort = sortParam === "ending" || sortParam === "newest" ? sortParam : "best";
  const set = (next: { store?: Store | null; sort?: Sort }) => {
    const p = new URLSearchParams(window.location.search);
    const values = { store, sort, ...next };
    if (values.store) p.set("store", values.store);
    else p.delete("store");
    if (values.sort !== "best") p.set("sort", values.sort);
    else p.delete("sort");
    const query = p.toString();
    window.history.pushState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    window.dispatchEvent(new Event("freebie:address"));
  };
  return { store, sort, set };
}

function arrange(items: Item[], store: Store | null, sort: Sort): Item[] {
  const chosen = store ? items.filter((item) => item.store === store) : items;
  if (sort === "best") return chosen;
  const sorted = [...chosen];
  if (sort === "ending") sorted.sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity));
  else sorted.sort((a, b) => b.firstSeenAt - a.firstSeenAt);
  return sorted;
}

const count = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;

function SectionHead({ id, title, n, note }: { id: string; title: string; n: number; note?: string }) {
  return (
    <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-line pb-2">
      <h2 id={id} className="text-xl font-bold sm:text-2xl">
        {title}
      </h2>
      <p className="shrink-0 text-sm text-muted">{note ?? count(n)}</p>
    </div>
  );
}

function Shelved({ item, eager, sizes }: { item: Item; eager?: boolean; sizes: string }) {
  return (
    <Link href={`/g/${item.slug}`} tabIndex={-1} aria-hidden="true" className="block">
      <Artwork url={item.imageUrl} title={item.title} sizes={sizes} eager={eager} className="rounded-t-sm" />
      <div className="h-1.5 bg-rail" />
    </Link>
  );
}

function Hero({ item }: { item: Item }) {
  return (
    <article className="grid items-start gap-x-8 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div>
        <Shelved item={item} eager sizes="(min-width: 768px) 60vw, 100vw" />
        {item.blurb ? (
          <p className="mt-4 line-clamp-3 max-w-prose text-[15px] leading-relaxed text-muted max-md:hidden">{item.blurb}</p>
        ) : null}
      </div>
      <div className="mx-2 md:mx-0">
        <Label item={item} size="xl" />
        <Claim item={item} className="mt-3 min-h-12 w-full text-base" />
      </div>
    </article>
  );
}

function Card({ item, size = "md" }: { item: Item; size?: "lg" | "md" }) {
  return (
    <li className="flex flex-col">
      <Shelved
        item={item}
        sizes={size === "lg" ? "(min-width: 768px) 50vw, 100vw" : "(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"}
      />
      <div className="mx-2 flex flex-1 flex-col">
        <Label item={item} size={size} />
        <Claim item={item} className="mt-2.5 w-full" />
      </div>
    </li>
  );
}

function Row({ item }: { item: Item }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-line py-3 md:grid-cols-[minmax(0,1fr)_5.5rem_11.5rem_12rem]">
      <div className="min-w-0">
        <h3 className="font-semibold leading-snug [overflow-wrap:anywhere]">
          <Link href={`/g/${item.slug}`} className="hover:underline underline-offset-2">
            {item.title}
          </Link>
        </h3>
        <p className="text-sm text-muted">{placeText(item)}</p>
      </div>
      <p className="text-right text-sm text-muted">
        {item.priceCents ? (
          <>
            <span className="sr-only">Normally </span>
            <s>{price(item.priceCents)}</s>
          </>
        ) : (
          "Price not known"
        )}
      </p>
      <div className="flex min-w-0 items-center gap-2.5 text-sm">
        <Barcode item={item} height={18} digits={false} className="w-12 shrink-0 text-ink" />
        <TimeLeft item={item} when={false} />
      </div>
      <Claim item={item} quiet className="min-h-10 justify-self-end px-3 text-sm" />
    </li>
  );
}

export function Shelf({ items }: { items: Item[] }) {
  const stores = STORES.filter((s) => items.some((item) => item.store === s));
  const { store, sort, set } = useAddress(stores);
  const [allSmall, setAllSmall] = useState(false);
  const shown = arrange(items, store, sort);
  const big = shown.filter((item) => item.tier === "big");
  const good = shown.filter((item) => item.tier === "good");
  const small = shown.filter((item) => item.tier === "small");
  const smallShown = allSmall ? small : small.slice(0, SMALL_PREVIEW);
  const perStore = (s: Store) => items.filter((item) => item.store === s).length;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-12 sm:gap-16">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Show games from"
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
        >
          {[null, ...stores].map((s) => {
            const active = store === s;
            return (
              <button
                key={s ?? "all"}
                type="button"
                aria-pressed={active}
                onClick={() => set({ store: s })}
                className={`min-h-10 shrink-0 rounded-sm border px-3 text-sm whitespace-nowrap ${
                  active ? "border-ink bg-ink font-semibold text-page" : "border-line bg-surface hover:border-ink/50"
                }`}
              >
                {s ? STORE_LABEL[s] : "All stores"}
                <span className={active ? "ml-1.5" : "ml-1.5 text-muted"}>{s ? perStore(s) : items.length}</span>
              </button>
            );
          })}
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm text-muted">
          Sort
          <select
            value={sort}
            onChange={(event) => set({ sort: event.target.value as Sort })}
            className="min-h-10 rounded-sm border border-line bg-surface px-2 text-ink"
          >
            {Object.entries(SORTS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {big.length > 0 ? (
        <section aria-labelledby="big">
          <SectionHead id="big" title="Big games" n={big.length} />
          <Hero item={big[0]} />
          {big.length > 1 ? (
            <ul className="mt-10 grid gap-x-6 gap-y-10 md:grid-cols-2">
              {big.slice(1).map((item) => (
                <Card key={item.slug} item={item} size="lg" />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {good.length > 0 ? (
        <section aria-labelledby="good">
          <SectionHead id="good" title="Worth claiming" n={good.length} />
          <ul className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {good.map((item) => (
              <Card key={item.slug} item={item} />
            ))}
          </ul>
        </section>
      ) : null}

      {small.length > 0 ? (
        <section aria-labelledby="small">
          <SectionHead id="small" title="Small games" n={small.length} />
          <ul className="border-t border-line">
            {smallShown.map((item) => (
              <Row key={item.slug} item={item} />
            ))}
          </ul>
          {small.length > SMALL_PREVIEW && !allSmall ? (
            <button
              type="button"
              onClick={() => setAllSmall(true)}
              className="mt-4 min-h-11 w-full rounded-sm border border-line bg-surface px-4 font-semibold hover:border-ink/50 sm:w-auto"
            >
              Show all {small.length}
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
