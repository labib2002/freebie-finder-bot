"use client";

import Link from "next/link";
import { useMine } from "./mine.ts";

export function YourGamesLink() {
  const count = useMine().owned.length;
  return (
    <Link
      href="/mine"
      className="inline-flex min-h-11 items-center gap-1 text-[15px] sm:gap-1.5 sm:px-1 font-semibold underline decoration-label decoration-2 underline-offset-4 hover:decoration-ink"
    >
      Your games
      {count > 0 ? (
        <span className="condensed inline-block rounded-sm bg-label px-1.5 pt-px text-[16px] leading-tight text-label-ink no-underline">
          <span className="sr-only">, </span>
          {count}
        </span>
      ) : null}
    </Link>
  );
}
