"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { STORES, type Store } from "../engine/types.ts";
import { STORE_LABEL, countryName, price } from "../format.ts";
import { Artwork } from "./Artwork.tsx";
import { Barcode } from "./Barcode.tsx";
import { RowClaim, TimeLeft } from "./Claim.tsx";
import { ClaimBlock } from "./ClaimBlock.tsx";
import { useClock } from "./Clock.tsx";
import { Box } from "./Have.tsx";
import { About, Label } from "./Label.tsx";
import { StoreLogo } from "./StoreLogo.tsx";
import { useClosed, useCountry } from "./country.ts";
import type { Item } from "./item.ts";
import { hideMine, useMine } from "./mine.ts";
import { companions, linesOf } from "./order-lines.ts";
import { type Mine, standing } from "./owned.ts";
import { Stamp, ownedLine, useStanding } from "./Yours.tsx";

const SORTS = { best: "Best first", ending: "Ending soon", newest: "Newest" } as const;
type Sort = keyof typeof SORTS;
const SMALL_PREVIEW = 8;
/** By then we know the visitor's country and what they have. */
const SETTLED = 1200;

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

const isMine = (mine: Mine, item: Item) => standing(mine, item).kind === "here";

/** What stays on the page when the visitor hides what they have. */
function useShown(items: Item[]) {
  const mine = useMine();
  return mine.hide ? items.filter((item) => !isMine(mine, item)) : items;
}

const HOW: Record<Item["tier"], string> = {
  big: "Normally $20 or more and well liked, or cheaper and loved by thousands of players.",
  good: "Picked by the shop itself, or well liked by players.",
  small: "Low price, few reviews or mixed ones.",
};

function SectionHead({ id, title, n, how }: { id: string; title: string; n: number; how: string }) {
  return (
    <>
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-2">
        <h2 id={id} className="text-xl font-bold sm:text-2xl">
          {title}
        </h2>
        <p className="shrink-0 text-sm text-muted">{count(n)}</p>
      </div>
      <p className="mt-2 mb-5 text-sm leading-snug text-muted">{how}</p>
    </>
  );
}

function Shelved({ item, eager, sizes }: { item: Item; eager?: boolean; sizes: string }) {
  return (
    <Link href={`/g/${item.slug}`} tabIndex={-1} aria-hidden="true" className="block">
      <Artwork url={item.imageUrl} title={item.title} sizes={sizes} eager={eager} className="rounded-t-sm">
        <Stamp item={item} />
      </Artwork>
      <div className="h-1.5 bg-rail" />
    </Link>
  );
}

function Hero({ item, others }: { item: Item; others?: Item[] }) {
  return (
    <article className="grid items-start gap-x-6 md:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-x-8">
      <div>
        <Shelved item={item} eager sizes="(min-width: 768px) 60vw, 100vw" />
        {item.blurb ? (
          <p className="mt-4 line-clamp-3 max-w-prose text-[15px] leading-relaxed text-muted max-md:hidden">{item.blurb}</p>
        ) : null}
      </div>
      <div className="mx-2 md:mx-0">
        <Label item={item} size="xl" />
        <ClaimBlock item={item} size="hero" others={others} className="mt-3" />
      </div>
    </article>
  );
}

/** The parts of a card are rows of the shelf's own grid. So they start at the same height in every card next to each other. */
const SHELF = "-mb-10 grid gap-x-6";

function Card({ item, others, size = "md" }: { item: Item; others?: Item[]; size?: "lg" | "md" }) {
  return (
    <li className="row-span-5 mb-10 grid grid-cols-[minmax(0,1fr)] grid-rows-subgrid">
      <Shelved
        item={item}
        sizes={size === "lg" ? "(min-width: 768px) 50vw, 100vw" : "(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"}
      />
      <Label item={item} size={size} className="mx-2" />
      <ClaimBlock item={item} others={others} className="mx-2 pt-2.5" />
    </li>
  );
}

/** A compact line: small games, and the Amazon Prime list. */
function Row({ item }: { item: Item }) {
  const s = useStanding(item);
  const { now } = useClock();
  const closed = useClosed(item);
  const note = ownedLine(s, now) ?? (closed ? `Not available in ${countryName(closed)}` : null);
  const mine = s.kind === "here";
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-x-3 border-b border-line py-3.5 md:col-span-full md:min-h-18 md:grid-cols-subgrid md:items-center md:gap-x-5 md:py-2">
      <div className="flex max-md:row-span-2 max-md:items-start">
        <StoreLogo store={item.store} className={`size-7 ${mine ? "opacity-50" : ""}`} />
      </div>
      <div className="max-md:contents md:min-w-0">
        <h3 className={`font-semibold leading-snug [overflow-wrap:anywhere] ${mine ? "text-muted" : ""}`}>
          <Link href={`/g/${item.slug}`} className="hover:underline underline-offset-2">
            {item.title}
          </Link>
        </h3>
        <p className="mt-0.5 text-sm text-muted max-md:col-span-2 max-md:col-start-2 max-md:row-start-2">
          <About item={item} note={note} row />
        </p>
      </div>
      <p className="text-right text-sm leading-snug whitespace-nowrap text-muted max-md:col-start-3 max-md:row-start-1 md:max-w-20 md:whitespace-normal">
        {item.priceCents ? (
          <>
            <span className="sr-only">Normally </span>
            <s>{price(item.priceCents)}</s>
          </>
        ) : item.store === "prime" ? null : (
          "Price not known"
        )}
      </p>
      <div className="col-span-2 col-start-2 mt-2.5 flex flex-wrap items-center justify-between gap-2 md:contents">
        <div className="flex items-center gap-2.5 text-sm leading-snug">
          <Barcode item={item} height={18} digits={false} className={`w-12 shrink-0 text-ink max-lg:hidden ${mine ? "opacity-40" : ""}`} />
          <TimeLeft item={item} when={false} />
        </div>
        <RowClaim item={item} className="ml-auto md:justify-self-end" />
      </div>
    </li>
  );
}

function Rows({ items }: { items: Item[] }) {
  return (
    <ul className="border-t border-line md:grid md:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] md:gap-x-5">
      {items.map((item) => (
        <Row key={item.slug} item={item} />
      ))}
    </ul>
  );
}

/** The shops as logos. Only the picked one also shows its name. */
function StorePick({ items, stores, store, pick }: { items: Item[]; stores: Store[]; store: Store | null; pick: (store: Store | null) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  // On a phone the bar is wider than the screen, and the picked shop must not hide behind its edge.
  useEffect(() => {
    const picked = bar.current?.querySelector("[aria-pressed=true]");
    if (!bar.current || !picked) return;
    const [outer, inner] = [bar.current.getBoundingClientRect(), picked.getBoundingClientRect()];
    bar.current.scrollLeft += inner.left + inner.width / 2 - outer.left - outer.width / 2;
  }, [store]);
  return (
    <div
      ref={bar}
      role="group"
      aria-label="Show games from"
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] max-sm:w-[calc(100%+2rem)] motion-safe:scroll-smooth sm:mx-0 sm:max-w-full sm:flex-wrap sm:overflow-visible sm:px-0"
    >
      {[null, ...stores].map((s) => {
        const active = store === s;
        return (
          <button
            key={s ?? "all"}
            type="button"
            aria-pressed={active}
            onClick={() => pick(s)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-sm border px-3 text-sm whitespace-nowrap ${
              active ? "border-ink bg-ink font-semibold text-page" : "border-line bg-surface hover:border-ink/50"
            }`}
          >
            {s ? <StoreLogo store={s} named={!active} className="size-5" /> : "All"}
            {s && active ? STORE_LABEL[s] : null}
            <span className={active ? "" : "text-muted"}>{s ? items.filter((item) => item.store === s).length : items.length}</span>
          </button>
        );
      })}
    </div>
  );
}

function HideMine({ n }: { n: number }) {
  const mine = useMine();
  if (n === 0) return null;
  return (
    <button
      type="button"
      aria-pressed={mine.hide}
      onClick={() => hideMine(!mine.hide)}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-sm border px-3 text-sm whitespace-nowrap ${
        mine.hide ? "border-ink bg-surface font-semibold" : "border-line bg-surface hover:border-ink/50"
      }`}
    >
      <Box on={mine.hide} />
      Hide owned
      <span className="text-muted">{n}</span>
    </button>
  );
}

/** `prime` is listed elsewhere on the page and only counts towards "Hide owned". */
export function Shelf({ items, prime = [] }: { items: Item[]; prime?: Item[] }) {
  const mine = useMine();
  const stores = STORES.filter((s) => items.some((item) => item.store === s));
  const { store, sort, set } = useAddress(stores);
  const [allSmall, setAllSmall] = useState(false);
  const chosen = arrange(items, store, sort);
  const shown = mine.hide ? chosen.filter((item) => !isMine(mine, item)) : chosen;
  const big = shown.filter((item) => item.tier === "big");
  const good = shown.filter((item) => item.tier === "good");
  const small = shown.filter((item) => item.tier === "small");
  const smallShown = allSmall ? small : small.slice(0, SMALL_PREVIEW);
  const owned = [...items, ...prime].filter((item) => isMine(mine, item)).length;
  const country = useCountry();
  const { now } = useClock();
  const epic = items.filter((item) => item.store === "epic");
  // One switch on the page is enough. It belongs to the best Epic game that can still be claimed.
  const lead = [...big, ...good].find((item) => companions(linesOf(item, epic, mine, country, now), item) > 0);
  const othersFor = (item: Item) => (item === lead ? epic : undefined);

  // Our messages link to "#epic", where games can be left out of the order. With only small ones left, that is on the page of a game.
  const router = useRouter();
  const toTheOrder = useEffectEvent(() => {
    const item = lead ? undefined : small.find((game) => companions(linesOf(game, epic, mine, country, now), game) > 0);
    if (item) router.replace(`/g/${item.slug}#epic`);
  });
  useEffect(() => {
    if (window.location.hash !== "#epic") return;
    const timer = setTimeout(() => toTheOrder(), SETTLED);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-12 sm:gap-16">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <StorePick items={items} stores={stores} store={store} pick={(next) => set({ store: next })} />
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
          <HideMine n={owned} />
          <label className="flex shrink-0 items-center gap-2 text-sm text-muted">
            Sort
            <select
              value={sort}
              onChange={(event) => set({ sort: event.target.value as Sort })}
              className="min-h-11 rounded-sm border border-line bg-surface px-2 text-ink"
            >
              {Object.entries(SORTS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {chosen.length > 0 && shown.length === 0 ? (
        <p className="text-lg text-muted">You have every game shown here. Turn off "Hide owned" to see them again.</p>
      ) : null}

      {big.length > 0 ? (
        <section aria-labelledby="big">
          <SectionHead id="big" title="Big games" n={big.length} how={HOW.big} />
          <Hero item={big[0]} others={othersFor(big[0])} />
          {big.length > 1 ? (
            <ul className={`mt-10 md:grid-cols-2 ${SHELF}`}>
              {big.slice(1).map((item) => (
                <Card key={item.slug} item={item} others={othersFor(item)} size="lg" />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {good.length > 0 ? (
        <section aria-labelledby="good">
          <SectionHead id="good" title="Worth claiming" n={good.length} how={HOW.good} />
          <ul className={`sm:grid-cols-2 lg:grid-cols-3 ${SHELF}`}>
            {good.map((item) => (
              <Card key={item.slug} item={item} others={othersFor(item)} />
            ))}
          </ul>
        </section>
      ) : null}

      {small.length > 0 ? (
        <section aria-labelledby="small">
          <SectionHead id="small" title="Small games" n={small.length} how={HOW.small} />
          <Rows items={smallShown} />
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

/** The Amazon Prime list on the front page, with the same rows as the shelf. */
export function PrimeShelf({ items }: { items: Item[] }) {
  const shown = useShown(items);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="prime" className="scroll-mt-6">
      <SectionHead id="prime" title="With Amazon Prime" n={shown.length} how="You need an Amazon Prime membership to claim these." />
      <Rows items={shown} />
    </section>
  );
}
