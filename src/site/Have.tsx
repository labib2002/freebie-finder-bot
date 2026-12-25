"use client";

import type { Item } from "./item.ts";
import { have, haveNot } from "./mine.ts";
import { useStanding } from "./Yours.tsx";

export function Box({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-5 shrink-0 place-items-center rounded-[3px] border-2 ${on ? "border-ink bg-ink text-page" : "border-ink/50 bg-surface"}`}
    >
      {on ? (
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" focusable="false">
          <path d="M3 8.5l3.2 3L13 4.5" />
        </svg>
      ) : null}
    </span>
  );
}

function useHave(item: Item) {
  const on = useStanding(item).kind === "here";
  return { on, flip: () => (on ? haveNot(item.game) : have(item)) };
}

/** On cards and the game page, under the claim buttons. */
export function HaveButton({ item }: { item: Item }) {
  const { on, flip } = useHave(item);
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={flip}
      className="-ml-1 inline-flex min-h-11 items-center gap-2.5 rounded-sm px-1 text-[15px] font-medium"
    >
      <Box on={on} />
      I have it<span className="sr-only">: {item.title}</span>
    </button>
  );
}

/** At the start of a compact row. */
export function HaveBox({ item, className = "" }: { item: Item; className?: string }) {
  const { on, flip } = useHave(item);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`I have ${item.title}`}
      onClick={flip}
      className={`grid size-11 place-items-center rounded-sm ${className}`}
    >
      <Box on={on} />
    </button>
  );
}
