"use client";

import type { Item } from "./item.ts";
import { have, haveNot } from "./mine.ts";
import { useStanding } from "./Yours.tsx";

const Tick = () => (
  <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" focusable="false">
    <path d="M3 8.5l3.2 3L13 4.5" />
  </svg>
);

export function Box({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-5 shrink-0 place-items-center rounded-[3px] border-2 ${on ? "border-ink bg-ink text-page" : "border-ink/50 bg-surface"}`}
    >
      {on ? <Tick /> : null}
    </span>
  );
}

const LOOK = {
  label: {
    cell: "rounded-br-sm border-l px-3.5 focus-visible:-outline-offset-5",
    on: "border-label-ink bg-label-ink text-label focus-visible:outline-label",
    off: "border-label-ink/25 hover:bg-label-ink/10",
  },
  row: {
    cell: "relative -ml-px min-h-11 rounded-r-sm border px-2.5 text-sm hover:z-1 focus-visible:z-1 md:px-3",
    on: "border-ink bg-ink text-page",
    off: "border-ink/25 text-muted hover:border-ink hover:text-ink",
  },
};

/** "I have it": the last cell of a price label, and of the buttons in a compact row. */
export function HaveCell({ item, look }: { item: Item; look: keyof typeof LOOK }) {
  const on = useStanding(item).kind === "here";
  const l = LOOK[look];
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => (on ? haveNot(item.game) : have(item))}
      className={`inline-flex shrink-0 items-center gap-2 font-semibold whitespace-nowrap ${l.cell} ${on ? l.on : l.off}`}
    >
      <span aria-hidden="true" className={`grid size-[18px] shrink-0 place-items-center rounded-[3px] border-2 border-current ${on ? "" : "opacity-60"}`}>
        {on ? <Tick /> : null}
      </span>
      <span>
        I have it<span className="sr-only">: {item.title}</span>
      </span>
    </button>
  );
}
