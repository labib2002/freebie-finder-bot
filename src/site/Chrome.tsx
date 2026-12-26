import Link from "next/link";
import type { ReactNode } from "react";
import { config } from "../config.ts";
import { YourGamesLink } from "./YourGamesLink.tsx";

export const SITE_NAME = "Freebie Finder";

export function Mark({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`condensed inline-grid h-7 w-6 place-items-center rounded-[3px] bg-label pt-px text-[22px] leading-none text-label-ink ${className}`}
    >
      0
    </span>
  );
}

export function TopBar({ alerts = false }: { alerts?: boolean }) {
  return (
    <header className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 pt-4 sm:gap-4 sm:px-6 sm:pt-6">
      <Link href="/" className="inline-flex min-h-11 shrink-0 items-center gap-2 text-[16px] font-bold sm:gap-2.5 sm:text-[17px]">
        <Mark />
        {SITE_NAME}
      </Link>
      <nav aria-label="Main" className="flex items-center gap-2.5 max-sm:[font-stretch:88%] sm:gap-5">
        {alerts ? (
          <a href="#alerts" className="inline-flex min-h-11 items-center text-[15px] font-semibold underline decoration-2 underline-offset-4 hover:decoration-ink decoration-label sm:px-1">
            Get alerts
          </a>
        ) : null}
        <YourGamesLink />
      </nav>
    </header>
  );
}

export function Page({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">{children}</main>;
}

const link = "underline decoration-line underline-offset-4 hover:decoration-ink";

export function Footer({ children, egdata = Boolean(config.egdataKey) }: { children?: ReactNode; egdata?: boolean }) {
  return (
    <footer className="mx-auto max-w-6xl px-4 pb-10 text-sm text-muted sm:px-6">
      <div className="flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid gap-2">
          <p>{children ?? <Link href="/status" className={link}>How the checks are going</Link>}</p>
          <p>
            Some listings come from{" "}
            <a href="https://www.gamerpower.com" className={link}>
              GamerPower
            </a>{" "}
            and{" "}
            <a href="https://eikowagenknecht.com/lootscraper/" className={link}>
              LootScraper
            </a>
            .
            {egdata ? (
              <>
                {" "}
                Epic data from{" "}
                <a href="https://egdata.app" className={link}>
                  egdata.app
                </a>
                .
              </>
            ) : null}
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-2">
          <li>
            <Link href="/how" className={link}>
              How this works
            </Link>
          </li>
          <li>
            <Link href="/mine" className={link}>
              Your games
            </Link>
          </li>
          <li>
            <a href="/feed.xml" className={link}>
              RSS feed
            </a>
          </li>
          <li>
            <a href="/calendar.ics" className={link}>
              Calendar
            </a>
          </li>
          <li>
            <a href="/api/giveaways" className={link}>
              JSON
            </a>
          </li>
        </ul>
      </div>
    </footer>
  );
}
