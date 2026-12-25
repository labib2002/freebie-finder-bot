"use client";

import Link from "next/link";
import { useEffect } from "react";
import { duration } from "../format.ts";
import { useClock } from "./Clock.tsx";
import { ago } from "./time.ts";

const HEAL_AFTER = 80 * 60_000;
const WARN_AFTER = 3 * 3_600_000;
let asked = false;

/** An old list asks the server, once, to start a fresh check. */
function useHeal(lastPassAt: number | null) {
  useEffect(() => {
    if (asked) return;
    if (lastPassAt !== null && Date.now() - lastPassAt < HEAL_AFTER) return;
    asked = true;
    const key = `freebie:heal:${lastPassAt ?? "never"}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {}
    fetch("/api/health", { cache: "no-store" }).catch(() => {});
  }, [lastPassAt]);
}

export function StaleNotice({ lastPassAt }: { lastPassAt: number | null }) {
  const { now } = useClock();
  if (lastPassAt === null || now - lastPassAt < WARN_AFTER) return null;
  return (
    <p role="status" className="mt-6 border-l-4 border-urgent pl-3 text-[15px]">
      The last check was {duration(now - lastPassAt)} ago, so this list may be out of date.
    </p>
  );
}

export function LastChecked({
  lastPassAt,
  sourcesOk,
  sourcesTotal,
}: {
  lastPassAt: number | null;
  sourcesOk: number;
  sourcesTotal: number;
}) {
  useHeal(lastPassAt);
  const { now } = useClock();
  const checked = lastPassAt === null ? "Not checked yet." : `Last checked ${ago(lastPassAt, now)}.`;
  const sources =
    sourcesTotal === 0
      ? ""
      : ` ${sourcesOk} of ${sourcesTotal} ${sourcesTotal === 1 ? "source is" : "sources are"} answering.`;
  return (
    <Link href="/status" className="underline decoration-line underline-offset-4 hover:decoration-ink">
      {checked}
      {sources}
    </Link>
  );
}
