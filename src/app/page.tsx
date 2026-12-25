import Link from "next/link";
import type { ReactNode } from "react";
import { config } from "../config.ts";
import { database } from "../db/client.ts";
import { getHome } from "../db/queries.ts";
import { STORE_LABEL, placeText, price } from "../format.ts";
import { Barcode } from "../site/Barcode.tsx";
import { Footer, Page, TopBar } from "../site/Chrome.tsx";
import { Claim, TimeLeft } from "../site/Claim.tsx";
import { Ago, ClockProvider, Moment, Until } from "../site/Clock.tsx";
import { LastChecked, StaleNotice } from "../site/Freshness.tsx";
import { PushButton } from "../site/PushButton.tsx";
import { Shelf } from "../site/Shelf.tsx";
import { toItem } from "../site/item.ts";

export const revalidate = 3600;

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="scroll-mt-6">
      <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-line pb-2">
        <h2 id={id} className="text-xl font-bold sm:text-2xl">
          {title}
        </h2>
        {note ? <p className="shrink-0 text-sm text-muted">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

const linkClass = "underline decoration-line underline-offset-4 hover:decoration-ink";

export default async function Home() {
  const home = await getHome(await database());
  const renderedAt = Date.now();
  const live = home.live.map((g) => toItem(g, g.tier === "big"));
  const prime = home.prime.map((g) => toItem(g));
  const justEnded = home.justEnded.map((g) => toItem(g));
  const totalCents = live.reduce((sum, item) => sum + (item.priceCents ?? 0), 0);
  const dollars = `$${Math.round(totalCents / 100).toLocaleString("en-US")}`;
  const lastPassAt = home.lastPassAt?.getTime() ?? null;

  const channel = home.bot?.channelName ? `https://t.me/${home.bot.channelName}` : null;
  const bot = home.bot?.username ? `https://t.me/${home.bot.username}?start=site` : null;
  const pushKey = config.push.publicKey;
  const hasAlerts = Boolean(channel || bot || pushKey);

  return (
    <ClockProvider renderedAt={renderedAt}>
      <TopBar alerts={hasAlerts} />
      <Page>
        <div className="pt-10 pb-10 sm:pt-16 sm:pb-14">
          <h1 className="condensed max-w-[14ch] text-[52px] leading-[0.9] sm:text-[88px] lg:text-[104px]">
            {lastPassAt === null && live.length === 0
              ? "The first check is running."
              : live.length === 0
              ? "No games are free right now."
              : `${live.length} ${live.length === 1 ? "game is" : "games are"} free right now.`}
          </h1>
          {totalCents >= 100 ? (
            <p className="mt-5 text-xl sm:text-2xl">
              {live.length === 1 ? "It normally costs " : "Together they normally cost "}
              <span className="condensed inline-block rounded-sm bg-label px-2 pt-0.5 align-[-0.05em] text-[1.35em] leading-tight text-label-ink">
                {dollars}
              </span>
              .
            </p>
          ) : null}
          {live.length === 0 && lastPassAt === null ? (
            <p className="mt-5 max-w-prose text-lg text-muted">The free games will appear here in a few minutes.</p>
          ) : live.length === 0 ? (
            <p className="mt-5 max-w-prose text-lg text-muted">
              New ones appear most weeks. {hasAlerts ? "Get told when the next one starts." : ""}
            </p>
          ) : null}
          <StaleNotice lastPassAt={lastPassAt} />
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-16 sm:gap-20">
          {live.length > 0 ? <Shelf items={live} /> : null}

          {home.upcoming.length > 0 ? (
            <Section id="coming-up" title="Coming up" note="In your time zone">
              <ul className="grid gap-x-6 sm:grid-cols-2">
                {home.upcoming.map((u) => (
                  <li key={`${u.source}-${u.title}-${u.startsAt.getTime()}`} className="flex items-baseline justify-between gap-4 border-b border-line py-3">
                    <div className="min-w-0">
                      <p className="font-semibold [overflow-wrap:anywhere]">{u.mystery ? "A mystery game" : u.title}</p>
                      <p className="text-sm text-muted">{STORE_LABEL[u.store]}</p>
                    </div>
                    <p className="shrink-0 text-right text-sm">
                      <span className="block font-semibold">
                        Starts <Moment at={u.startsAt.getTime()} />
                      </span>
                      <span className="text-muted">
                        <Until at={u.startsAt.getTime()} />
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {prime.length > 0 ? (
            <Section id="prime" title="With Amazon Prime" note={`${prime.length} ${prime.length === 1 ? "game" : "games"}`}>
              <p className="-mt-1 mb-3 text-[15px] text-muted">You need an Amazon Prime membership to claim these.</p>
              <ul className="border-t border-line">
                {prime.map((item) => (
                  <li
                    key={item.slug}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-line py-3 md:grid-cols-[minmax(0,1fr)_5.5rem_11.5rem_12rem]"
                  >
                    <div className="min-w-0">
                      <h3 className="font-semibold leading-snug [overflow-wrap:anywhere]">
                        <Link href={`/g/${item.slug}`} className="hover:underline underline-offset-2">
                          {item.title}
                        </Link>
                      </h3>
                      <p className="text-sm text-muted">{item.via ? `Plays on ${item.via}` : "Amazon Games app"}</p>
                    </div>
                    <p className="text-right text-sm text-muted">
                      {item.priceCents ? (
                        <>
                          <span className="sr-only">Normally </span>
                          <s>{price(item.priceCents)}</s>
                        </>
                      ) : null}
                    </p>
                    <div className="flex min-w-0 items-center gap-2.5 text-sm">
                      <Barcode item={item} height={18} digits={false} className="w-12 shrink-0" />
                      <TimeLeft item={item} when={false} />
                    </div>
                    <Claim item={item} quiet className="min-h-10 justify-self-end px-3 text-sm" />
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {hasAlerts ? (
            <Section id="alerts" title="Get alerts">
              <ul className="grid gap-4 md:grid-cols-3">
                {channel ? (
                  <li className="flex flex-col gap-4 rounded-sm border border-line bg-surface p-5">
                    <div>
                      <h3 className="text-lg font-bold">Telegram channel</h3>
                      <p className="mt-1 text-[15px] text-muted">
                        The big and good games as they appear, and one roundup at 8 in the evening, Cairo time.
                      </p>
                    </div>
                    <a href={channel} rel="noopener" className="mt-auto inline-flex min-h-11 items-center justify-center self-start rounded-sm bg-ink px-4 font-semibold text-page hover:bg-ink/85">
                      Join the channel
                    </a>
                  </li>
                ) : null}
                {bot ? (
                  <li className="flex flex-col gap-4 rounded-sm border border-line bg-surface p-5">
                    <div>
                      <h3 className="text-lg font-bold">Your own Telegram bot</h3>
                      <p className="mt-1 text-[15px] text-muted">Choose your stores and how much you want to hear.</p>
                    </div>
                    <a href={bot} rel="noopener" className="mt-auto inline-flex min-h-11 items-center justify-center self-start rounded-sm bg-ink px-4 font-semibold text-page hover:bg-ink/85">
                      Open the bot
                    </a>
                  </li>
                ) : null}
                {pushKey ? (
                  <li className="flex flex-col gap-4 rounded-sm border border-line bg-surface p-5">
                    <div>
                      <h3 className="text-lg font-bold">This browser</h3>
                      <p className="mt-1 text-[15px] text-muted">A notification for big games.</p>
                    </div>
                    <div className="mt-auto">
                      <PushButton publicKey={pushKey} />
                    </div>
                  </li>
                ) : null}
              </ul>
            </Section>
          ) : null}

          {justEnded.length > 0 ? (
            <Section id="missed" title="Just missed">
              <ul className="grid gap-x-6 text-muted sm:grid-cols-2 lg:grid-cols-3">
                {justEnded.map((item) => (
                  <li key={item.slug} className="flex items-baseline justify-between gap-4 border-b border-line py-3">
                    <div className="min-w-0">
                      <Link href={`/g/${item.slug}`} className="text-ink/80 [overflow-wrap:anywhere] hover:underline underline-offset-2">
                        {item.title}
                      </Link>
                      <p className="text-sm">{placeText(item)}</p>
                    </div>
                    <p className="shrink-0 text-sm">
                      Ended <Ago at={item.endedAt ?? item.endsAt ?? item.firstSeenAt} />
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </div>
      </Page>
      <Footer>
        <LastChecked lastPassAt={lastPassAt} sourcesOk={home.sourcesOk} sourcesTotal={home.sourcesTotal} />
      </Footer>
    </ClockProvider>
  );
}
