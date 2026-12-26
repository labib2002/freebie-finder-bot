"use client";

import { useClock } from "./Clock.tsx";
import type { Item } from "./item.ts";
import { WIDTH, pattern } from "./bars.ts";
import { passedShare } from "./time.ts";

/** The bars are the time left: the share of the giveaway that has passed is faded out, from the left. */
export function Barcode({
  item,
  height = 34,
  digits = true,
  className = "",
}: {
  item: Pick<Item, "slug" | "startsAt" | "endsAt" | "firstSeenAt">;
  height?: number;
  digits?: boolean;
  className?: string;
}) {
  const { now } = useClock();
  const { bars, digits: number } = pattern(item.slug);
  const cut = passedShare(item, now) * WIDTH;
  return (
    <span className={`inline-flex flex-col ${className}`} aria-hidden="true" title={item.endsAt ? "Faded bars: the time that is already over" : undefined}>
      <svg
        className="bars block w-full"
        viewBox={`0 0 ${WIDTH} 10`}
        preserveAspectRatio="none"
        style={{ height }}
        focusable="false"
      >
        {bars.map((bar) => (
          <rect
            key={bar.x}
            x={bar.x}
            y={0}
            width={bar.w}
            height={bar.guard || !digits ? 10 : 8.6}
            data-gone={!bar.guard && bar.x + bar.w / 2 < cut ? "" : undefined}
          />
        ))}
      </svg>
      {digits ? (
        <span className="-mt-[3px] block text-center text-[10px] leading-none tracking-[0.18em] whitespace-nowrap [font-stretch:80%]">{number}</span>
      ) : null}
    </span>
  );
}
