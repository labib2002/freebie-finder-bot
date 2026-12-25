"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { STORE_LABEL, price } from "../format.ts";
import type { Owned } from "../people/api.ts";
import { Account, KeepList } from "./SignIn.tsx";
import { afterSignIn, haveAgain, haveNot, useMine } from "./mine.ts";

const noop = () => () => {};
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function Headline({ owned }: { owned: Owned[] }) {
  const total = owned.reduce((sum, o) => sum + (o.priceCents ?? 0), 0);
  return (
    <div className="pt-10 pb-10 sm:pt-16 sm:pb-14">
      <h1 className="condensed max-w-[14ch] text-[52px] leading-[0.9] sm:text-[88px] lg:text-[104px]">
        {owned.length} {owned.length === 1 ? "game is" : "games are"} yours.
      </h1>
      {total >= 100 ? (
        <p className="mt-5 text-xl sm:text-2xl">
          {owned.length === 1 ? "It normally costs " : "Together they normally cost "}
          <span className="condensed inline-block rounded-sm bg-label px-2 pt-0.5 align-[-0.05em] text-[1.35em] leading-tight text-label-ink">
            ${Math.round(total / 100).toLocaleString("en-US")}
          </span>
          .
        </p>
      ) : null}
    </div>
  );
}

function Empty() {
  return (
    <div className="pt-10 pb-10 sm:pt-16 sm:pb-14">
      <h1 className="condensed max-w-[14ch] text-[52px] leading-[0.9] sm:text-[88px] lg:text-[104px]">Nothing here yet.</h1>
      <p className="mt-5 max-w-prose text-lg text-muted">
        Press I have it on a game and it stays here. When it is given away again, we tell you that you already have it.
      </p>
      <Link href="/" className="mt-6 inline-flex min-h-11 items-center rounded-sm bg-ink px-4 font-semibold text-page hover:bg-ink/85">
        See what is free right now
      </Link>
    </div>
  );
}

function List({ owned }: { owned: Owned[] }) {
  const [removed, setRemoved] = useState<{ entry: Owned; index: number } | null>(null);
  const focusNext = useRef<string | null>(null);
  const grab = (key: string) => (element: HTMLElement | null) => {
    if (element && focusNext.current === key) {
      focusNext.current = null;
      element.focus();
    }
  };

  function remove(entry: Owned, index: number) {
    haveNot(entry.game);
    focusNext.current = "undo";
    setRemoved({ entry, index });
  }

  function undo(entry: Owned) {
    focusNext.current = entry.game;
    setRemoved(null);
    haveAgain(entry);
  }

  const rows: ({ kind: "game"; entry: Owned; index: number } | { kind: "gone"; entry: Owned })[] = owned.map((entry, index) => ({
    kind: "game",
    entry,
    index,
  }));
  if (removed && !owned.some((o) => o.game === removed.entry.game)) {
    rows.splice(Math.min(removed.index, rows.length), 0, { kind: "gone", entry: removed.entry });
  }

  return (
    <ul className="border-t border-line">
      {rows.map((row) =>
        row.kind === "gone" ? (
          <li key={`gone-${row.entry.game}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line py-3 text-muted">
            <p className="min-w-0 [overflow-wrap:anywhere]" role="status">
              Removed {row.entry.title}.
            </p>
            <button
              ref={grab("undo")}
              type="button"
              onClick={() => undo(row.entry)}
              className="inline-flex min-h-11 items-center rounded-sm border border-ink/25 px-4 font-semibold text-ink hover:border-ink"
            >
              Undo
            </button>
          </li>
        ) : (
          <li
            key={row.entry.game}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-line py-3 sm:grid-cols-[minmax(0,1fr)_6rem_auto]"
          >
            <div className="min-w-0">
              <h2 className="font-semibold leading-snug [overflow-wrap:anywhere]">
                <Link href={`/g/${row.entry.slug}`} className="hover:underline underline-offset-2">
                  {row.entry.title}
                </Link>
              </h2>
              <p className="text-sm text-muted">
                {row.entry.store === "other" ? "Another store" : STORE_LABEL[row.entry.store]}
                <span aria-hidden="true"> · </span>
                <span className="sr-only">, </span>
                since {day.format(row.entry.at)}
                {row.entry.priceCents ? (
                  <span className="sm:hidden">
                    <span aria-hidden="true"> · </span>
                    <span className="sr-only">, normally </span>
                    <s>{price(row.entry.priceCents)}</s>
                  </span>
                ) : null}
              </p>
            </div>
            <p className="hidden text-right text-sm text-muted sm:block">
              {row.entry.priceCents ? (
                <>
                  <span className="sr-only">Normally </span>
                  <s>{price(row.entry.priceCents)}</s>
                </>
              ) : null}
            </p>
            <button
              ref={grab(row.entry.game)}
              type="button"
              onClick={() => remove(row.entry, row.index)}
              aria-label={`Remove ${row.entry.title}`}
              className="inline-flex min-h-11 items-center rounded-sm border border-ink/25 px-3 text-sm font-semibold hover:border-ink"
            >
              Remove
            </button>
          </li>
        ),
      )}
    </ul>
  );
}

export function MyGames({ mail }: { mail: boolean }) {
  const hydrated = useHydrated();
  const mine = useMine();
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const came = query.get("in") === "steam";
    const problem = query.get("problem") === "steam";
    if (!came && !problem) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
    if (problem) setNotice("Steam did not confirm the sign-in. Try again.");
    else {
      setNotice("You are signed in.");
      afterSignIn().catch(() => {});
    }
  }, []);

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] pt-10 sm:pt-16">
        <h1 className="sr-only">Your games</h1>
      </div>
    );
  }

  return (
    <>
      {mine.owned.length > 0 ? (
        <>
          <Headline owned={mine.owned} />
          <List owned={mine.owned} />
        </>
      ) : (
        <Empty />
      )}
      <section aria-label="Your account" className="mt-14 grid gap-4 sm:mt-20">
        <p role="status" className="border-label text-lg font-semibold not-empty:border-l-4 not-empty:pl-3">
          {notice}
        </p>
        {mine.person ? <Account person={mine.person} mail={mail} say={setNotice} /> : <KeepList mail={mail} say={setNotice} />}
      </section>
    </>
  );
}
