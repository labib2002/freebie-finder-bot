"use client";

import { useEffect, useRef, useState } from "react";
import { have, notYet, useMine } from "./mine.ts";
import type { Game } from "./owned.ts";

const DAY = 86_400_000;
const AWAY = 5_000;

function names(games: Game[]): string {
  const titles = games.map((g) => g.title);
  if (titles.length <= 3) return `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
  return `${titles.slice(0, 2).join(", ")} and ${titles.length - 2} more`;
}

/** After a claim link, asks on the way back whether it worked. */
export function AskBar() {
  const mine = useMine();
  const [games, setGames] = useState<Game[]>([]);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fresh = mine.opened.filter((o) => Date.now() - o.at < DAY);
    if (fresh.length === 0) {
      setGames([]);
      if (mine.opened.length > 0) notYet();
      return;
    }
    const newest = Math.max(...fresh.map((o) => o.at));
    const check = () => {
      if (document.visibilityState !== "visible") return;
      setGames(Date.now() - newest >= AWAY ? fresh.map((o) => o.game) : []);
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [mine.opened]);

  const showing = games.length > 0;

  useEffect(() => {
    const node = bar.current;
    if (!showing || !node) return;
    const fit = () => {
      document.body.style.paddingBottom = `${node.offsetHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(node);
    return () => {
      watch.disconnect();
      document.body.style.paddingBottom = "";
    };
  }, [showing]);

  const question = games.length === 1 ? `Did you get ${games[0].title}?` : showing ? `Did you get these ${games.length} games?` : "";

  return (
    <>
      <p className="sr-only" aria-live="polite">
        {question}
      </p>
      {showing ? (
        <div
          ref={bar}
          role="region"
          aria-label="Did you get it"
          className="on-ink fixed inset-x-0 bottom-0 z-40 border-t-4 border-label bg-rail text-white shadow-[0_-2px_12px_rgb(0_0_0/0.25)] pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:px-2">
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="text-[17px] font-bold leading-snug [overflow-wrap:anywhere]">{question}</p>
              {games.length > 1 ? <p className="text-sm leading-snug text-white/80 [overflow-wrap:anywhere]">{names(games)}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => have(...games)}
                className="min-h-11 rounded-sm bg-label px-4 font-semibold text-label-ink hover:brightness-95"
              >
                {games.length === 1 ? "Yes, I have it" : "Yes, all of them"}
              </button>
              <button
                type="button"
                onClick={notYet}
                className="min-h-11 rounded-sm border border-white/50 px-4 font-semibold hover:border-white"
              >
                Not yet
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
