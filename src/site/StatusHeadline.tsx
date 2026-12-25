"use client";

import { useClock } from "./Clock.tsx";
import { ago } from "./time.ts";

const STOPPED_AFTER = 3 * 3_600_000;

export function StatusHeadline({ lastPassAt, failing, total }: { lastPassAt: number | null; failing: number; total: number }) {
  const { now } = useClock();
  const stopped = lastPassAt === null || now - lastPassAt > STOPPED_AFTER;
  const headline =
    total === 0 && lastPassAt === null
      ? "No checks have run yet"
      : stopped
        ? "The checks have stopped"
        : failing === 0
          ? "Everything is working"
          : `${failing} of ${total} sources ${failing === 1 ? "is" : "are"} not answering`;
  return (
    <>
      <h1 className="condensed mt-3 max-w-[18ch] text-[44px] leading-[0.95] sm:text-[72px]">{headline}.</h1>
      <p className={`mt-5 max-w-prose text-lg ${stopped ? "font-semibold text-urgent" : "text-muted"}`}>
        {lastPassAt === null
          ? "No check has finished yet."
          : `The last check finished ${ago(lastPassAt, now)}.${stopped ? " The list on the front page may be out of date." : ""}`}
      </p>
    </>
  );
}
