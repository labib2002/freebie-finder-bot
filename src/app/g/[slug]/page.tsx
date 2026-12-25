import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { database } from "../../../db/client.ts";
import { getGiveaway } from "../../../db/queries.ts";
import { PLATFORM_LABEL, SOURCE_LABEL, onStore, placeText, price } from "../../../format.ts";
import { Artwork } from "../../../site/Artwork.tsx";
import { Footer, Page, TopBar } from "../../../site/Chrome.tsx";
import { Claim } from "../../../site/Claim.tsx";
import { ClockProvider } from "../../../site/Clock.tsx";
import { Label } from "../../../site/Label.tsx";
import { toItem } from "../../../site/item.ts";
import { isSlug } from "../../../site/slug.ts";
import { dayUtc } from "../../../site/time.ts";

export const revalidate = 3600;

export async function generateStaticParams() {
  return [];
}

const load = cache(async (slug: string) => {
  if (!isSlug(slug)) notFound();
  return getGiveaway(await database(), slug);
});

type Props = { params: Promise<{ slug: string }> };

function and(words: string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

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
  const facts: [string, string][] = [
    ["Store", placeText(g)],
    ["Runs on", g.platforms.length ? and(g.platforms.map((p) => PLATFORM_LABEL[p])) : g.device === "mobile" ? "Phones" : "PC"],
  ];
  if (g.via && g.store === "prime") facts.push(["Claimed through", g.via]);
  if (g.via && g.store === "other") facts.push(["Good to know", "Another website hands out the keys, and they can run out"]);
  if (g.store === "prime") facts.push(["Needs", "An Amazon Prime membership"]);
  if (g.ratingPercent !== null && g.ratingCount) {
    facts.push(["Rating", `${g.ratingPercent}% positive from ${g.ratingCount.toLocaleString("en-US")} Steam reviews`]);
  }
  facts.push(["Confirmed by", and(g.sources.map((s) => SOURCE_LABEL[s]))]);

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
            <Artwork url={g.imageUrl} title={g.title} sizes="(min-width: 768px) 60vw, 100vw" eager className="rounded-t-sm" />
            <div className="h-1.5 bg-rail" />
          </div>
          <div className="mx-2 md:mx-0">
            <Label item={item} size="xl" heading="h1" link={false} />
            <Claim item={item} className="mt-3 min-h-12 w-full text-base" />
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
          <section aria-labelledby="before" className="md:col-start-2 md:row-start-2">
            <h2 id="before" className="text-lg font-bold">
              Earlier times it was free
            </h2>
            {history.length ? (
              <ul className="mt-2 border-t border-line text-[15px]">
                {history.map((h) => (
                  <li key={h.slug} className="flex justify-between gap-4 border-b border-line py-2.5">
                    <Link href={`/g/${h.slug}`} className="underline decoration-line underline-offset-4 hover:decoration-ink">
                      {dayUtc((h.startsAt ?? h.firstSeenAt).getTime())} {(h.startsAt ?? h.firstSeenAt).getUTCFullYear()}
                    </Link>
                    <span className="text-muted">
                      {h.endsAt || h.endedAt ? `until ${dayUtc((h.endedAt ?? h.endsAt)!.getTime())} ${(h.endedAt ?? h.endsAt)!.getUTCFullYear()}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[15px] text-muted">This is the first time we have seen it free here.</p>
            )}
          </section>
        </article>
      </Page>
      <Footer />
    </ClockProvider>
  );
}
