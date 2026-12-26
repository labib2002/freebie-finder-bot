import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { database } from "../../../db/client.ts";
import { getEpicOrder, getGiveaway } from "../../../db/queries.ts";
import { recordedSince } from "../../../engine/past.ts";
import { PLATFORM_LABEL, SOURCE_LABEL, STORE_LABEL, closedIn, countriesText, joinWords, onStore, placeText, price } from "../../../format.ts";
import { Artwork } from "../../../site/Artwork.tsx";
import { AskBar } from "../../../site/AskBar.tsx";
import { Footer, Page, TopBar } from "../../../site/Chrome.tsx";
import { ClaimBlock } from "../../../site/ClaimBlock.tsx";
import { ClockProvider } from "../../../site/Clock.tsx";
import { isoDay, isoDayText, releasedText } from "../../../site/days.ts";
import { Label } from "../../../site/Label.tsx";
import { type Time, otherPlace, timesFree } from "../../../site/before.ts";
import { toItem } from "../../../site/item.ts";
import { isSlug } from "../../../site/slug.ts";
import { Stamp, YoursNote } from "../../../site/Yours.tsx";

export const revalidate = 3600;

export async function generateStaticParams() {
  return [];
}

const load = cache(async (slug: string) => {
  if (!isSlug(slug)) notFound();
  return getGiveaway(await database(), slug);
});

type Props = { params: Promise<{ slug: string }> };

const NAMED_COUNTRIES = 12;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load((await params).slug);
  if (!page) return { title: "Not found" };
  const g = page.giveaway;
  const was = g.priceCents ? `, normally ${price(g.priceCents)}` : "";
  const description = `${g.title} is free to keep${onStore(g.store)}${was}.`;
  return {
    title: `${g.title} is free${onStore(g.store)}`,
    description,
    alternates: { canonical: `/g/${g.slug}` },
    openGraph: { title: `${g.title} is free${onStore(g.store)}`, description, type: "article" },
    robots: g.endedAt ? { index: false } : undefined,
  };
}

export default async function GiveawayPage({ params }: Props) {
  const page = await load((await params).slug);
  if (!page) notFound();
  const { giveaway: g, history } = page;
  const renderedAt = Date.now();
  const item = toItem(g, true);
  const ended = g.endedAt !== null || (g.endsAt !== null && g.endsAt.getTime() <= renderedAt);
  const others = g.store === "epic" && !ended ? (await getEpicOrder(await database())).filter((o) => o.id !== g.id).map((o) => toItem(o)) : [];
  const facts: [string, string][] = [
    ["Store", placeText(g)],
    ["Runs on", g.platforms.length ? g.platforms.map((p) => PLATFORM_LABEL[p]).join(", ") : g.device === "mobile" ? "Phones" : "PC"],
  ];
  if (g.genres?.length) facts.push(["Genre", g.genres.join(", ")]);
  if (g.developer) facts.push(["Made by", g.developer]);
  if (g.released) facts.push(["Came out", releasedText(g.released)]);
  if (g.via && g.store === "prime") facts.push(["Claimed through", g.via]);
  if (g.via && g.store === "other") facts.push(["Good to know", "Another website hands out the keys, and they can run out"]);
  if (g.store === "prime") facts.push(["Needs", "An Amazon Prime membership"]);
  if (g.ratingPercent !== null && g.ratingCount) {
    facts.push(["Rating", `${g.ratingPercent}% positive from ${g.ratingCount.toLocaleString("en-US")} Steam reviews`]);
  }
  const closed = closedIn(g.offers);
  if (closed.length) facts.push(["Not available in", countriesText(closed, NAMED_COUNTRIES)]);
  facts.push(["Confirmed by", joinWords(g.sources.map((s) => SOURCE_LABEL[s]))]);

  const ours: Time[] = history.map((h) => {
    const end = h.endedAt ?? h.endsAt;
    return { from: isoDay(h.startsAt ?? h.firstSeenAt), to: end ? isoDay(end) : null, slug: h.slug, place: otherPlace(g, h) };
  });
  const theirs: Time[] = (g.earlier ?? []).map(({ from, to, ...there }) => ({ from, to, slug: null, place: otherPlace(g, there) }));
  const before = timesFree(ours, theirs);
  const since = g.earlier ? recordedSince(g) : null;

  return (
    <ClockProvider renderedAt={renderedAt}>
      <TopBar />
      <Page>
        <p className="pt-6 pb-6 text-sm">
          <Link href="/" className="text-muted underline decoration-line underline-offset-4 hover:text-ink">
            All free games
          </Link>
        </p>
        {ended ? (
          <div role="status" className="mb-6 rounded-sm border border-line bg-surface p-4">
            <p className="font-bold">This giveaway has ended.</p>
            <p className="mt-1 text-[15px] text-muted">
              {g.title} can no longer be claimed for free.{" "}
              <Link href="/" className="font-semibold text-ink underline underline-offset-4">
                See what is free right now
              </Link>
            </p>
          </div>
        ) : null}
        <article className="grid items-start gap-x-10 gap-y-6 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className={ended ? "opacity-60 grayscale" : ""}>
            <Artwork url={g.imageUrl} title={g.title} sizes="(min-width: 768px) 60vw, 100vw" eager className="rounded-t-sm">
              <Stamp item={item} />
            </Artwork>
            <div className="h-1.5 bg-rail" />
          </div>
          <div className="mx-2 md:mx-0">
            <Label item={item} size="xl" heading="h1" link={false} />
            <YoursNote item={item} className="mt-3" />
            <ClaimBlock item={item} size="hero" others={others} className="mt-3" />
          </div>
          <div className="grid gap-8 md:col-start-1">
            {g.blurb ? <p className="max-w-prose text-[17px] leading-relaxed">{g.blurb}</p> : null}
            <dl className="grid max-w-prose grid-cols-[auto_minmax(0,1fr)] gap-x-6 border-t border-line text-[15px]">
              {facts.map(([term, value]) => (
                <div key={term} className="col-span-2 grid grid-cols-subgrid border-b border-line py-2.5">
                  <dt className="text-muted">{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          {before.length || since ? (
            <section aria-labelledby="before" className="md:col-start-2 md:row-start-2">
              <h2 id="before" className="text-lg font-bold">
                Earlier times it was free
              </h2>
              {before.length ? (
                <>
                  <ul className="mt-2 border-t border-line text-[15px]">
                    {before.map((time) => (
                      <li key={`${time.place} ${time.from}`} className="flex justify-between gap-4 border-b border-line py-2.5">
                        <span>
                          {time.slug ? (
                            <Link href={`/g/${time.slug}`} className="underline decoration-line underline-offset-4 hover:decoration-ink">
                              {isoDayText(time.from)}
                            </Link>
                          ) : (
                            isoDayText(time.from)
                          )}
                          {time.place ? <span className="block text-sm text-muted">{time.place}</span> : null}
                        </span>
                        <span className="text-muted">{time.to ? `until ${isoDayText(time.to)}` : ""}</span>
                      </li>
                    ))}
                  </ul>
                  {g.store === "epic" && before.some((time) => time.place === null) ? (
                    <p className="mt-2 text-[15px] text-muted">If you claimed it on Epic then, it is still in your Epic library.</p>
                  ) : null}
                </>
              ) : (
                <p className="mt-2 text-[15px] text-muted">
                  None on record. Our record of {STORE_LABEL[g.store]} {g.device === "mobile" ? "phone giveaways" : "giveaways"} starts in {since}.
                </p>
              )}
            </section>
          ) : null}
        </article>
      </Page>
      <Footer />
      <AskBar />
    </ClockProvider>
  );
}
