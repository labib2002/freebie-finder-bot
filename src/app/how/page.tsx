import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { config } from "../../config.ts";
import { mailReady } from "../../outlets/email.ts";
import { Barcode } from "../../site/Barcode.tsx";
import { Footer, Page, TopBar } from "../../site/Chrome.tsx";

export const metadata: Metadata = {
  title: "How this works",
  description: "Where the games come from, how they are sorted, and what we keep about you.",
};

const link = "underline decoration-line decoration-2 underline-offset-4 hover:decoration-ink";

const SECTIONS = [
  { id: "sources", title: "Where the games come from" },
  { id: "sorting", title: "How games are sorted" },
  { id: "facts", title: "Ratings, genres and descriptions" },
  { id: "epic", title: "Epic games in one click" },
  { id: "data", title: "Your data" },
] as const;

type Id = (typeof SECTIONS)[number]["id"];

function Section({ id, children }: { id: Id; children: ReactNode }) {
  const index = SECTIONS.findIndex((s) => s.id === id);
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 border-t border-line pt-8 sm:grid sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-8 sm:pt-10">
      <p aria-hidden="true" className="condensed text-[56px] leading-none text-muted sm:text-[80px]">
        {String(index + 1).padStart(2, "0")}
      </p>
      <div className="mt-3 sm:mt-0">
        <h2 id={`${id}-title`} className="text-2xl font-bold leading-tight sm:text-[32px]">
          {SECTIONS[index].title}
        </h2>
        <div className="mt-4 grid gap-4 text-lg leading-relaxed [&>p]:max-w-[62ch]">{children}</div>
      </div>
    </section>
  );
}

const SORTS = [
  {
    slug: "how-big",
    title: "Big games",
    tag: "With a sound",
    text: "The normal price is $20 or more and at least 70% of the Steam reviews are positive, or the shop gives it away itself and there are too few reviews to tell. A game from $5 counts too when at least 5,000 people reviewed it and 85% liked it. You get a message with a sound.",
    tone: "bg-label text-label-ink",
  },
  {
    slug: "how-good",
    title: "Worth claiming",
    tag: "Silent",
    text: "The shop itself gives it away, or players like it, or it normally costs $15 or more and has too few reviews to tell. You get a silent message.",
    tone: "bg-label text-label-ink",
  },
  {
    slug: "how-small",
    title: "Small games",
    tag: "8 pm roundup",
    text: "A low price, few reviews, or less than half of the reviews are positive. They wait for the roundup at 8 in the evening, Cairo time.",
    tone: "border border-ink/25 bg-surface text-ink",
  },
];

function SortLabel({ sort, place }: { sort: (typeof SORTS)[number]; place: number }) {
  return (
    <li className={`on-label flex flex-col gap-4 overflow-hidden rounded-sm p-4 shadow-[0_1px_0_rgb(0_0_0/0.25)] sm:p-5 ${sort.tone}`}>
      <div className="flex items-start justify-between gap-4">
        <h3 className="text-xl font-bold leading-tight">{sort.title}</h3>
        <p aria-hidden="true" className="condensed text-[44px] leading-[0.8]">
          {place}
        </p>
      </div>
      <p className="text-[15px] leading-relaxed">{sort.text}</p>
      <div className="mt-auto flex items-end justify-between gap-4 border-t border-current/25 pt-3">
        <p className="text-sm font-semibold">
          <span className="sr-only">How you hear: </span>
          {sort.tag}
        </p>
        <Barcode item={{ slug: sort.slug, startsAt: null, endsAt: null, firstSeenAt: 0 }} height={22} digits={false} className="w-24" />
      </div>
    </li>
  );
}

export default function HowPage() {
  return (
    <>
      <TopBar />
      <Page>
        <div className="pt-10 pb-10 sm:pt-16 sm:pb-14">
          <h1 className="condensed max-w-[14ch] text-[52px] leading-[0.9] sm:text-[88px] lg:text-[104px]">How this works.</h1>
          <nav aria-label="On this page" className="mt-8">
            <ol className="flex flex-wrap gap-x-6 gap-y-1 text-[17px]">
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className={`inline-flex min-h-11 items-center ${link}`}>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </div>

        <div className="grid gap-14 sm:gap-20">
          <Section id="sources">
            <p>
              Every 15 minutes during the day and every hour at night we ask Epic Games, Steam, GOG, Amazon Prime and GamerPower
              what is free. We ask itch.io to confirm its own games.
            </p>
            <p>The shop&apos;s own answer always beats what others say about it.</p>
            <p className="border-l-4 border-label pl-4 font-semibold">
              A game is listed only when you can keep it. No trials, no free weekends, no games that are always free.
            </p>
            <p>
              Epic leaves its phone games out of its own list. LootScraper publishes them minutes after they start.
              {config.egdataKey ? " Giveaways by developers on Epic come from egdata.app." : ""}
            </p>
            <p>
              <Link href="/status" className={link}>
                See how the checks are going
              </Link>
            </p>
          </Section>

          <Section id="sorting">
            <p>Every game lands on one of three shelves. That decides how loudly we tell you.</p>
            <ul className="my-2 grid gap-4 md:grid-cols-3">
              {SORTS.map((sort, i) => (
                <SortLabel key={sort.slug} sort={sort} place={i + 1} />
              ))}
            </ul>
            <p className="mt-2">
              Games from small shops count as worth claiming only with at least 500 reviews and 70% positive. We trust a rating
              from 50 reviews on.
            </p>
          </Section>

          <Section id="facts">
            <p>
              The rating is the share of positive reviews on Steam, whichever shop gives the game away. The genre is what most
              players on Steam call the game. The description and the developer come from its Steam page.
            </p>
            <p>The normal price comes from the shop, and from GamerPower or Steam when the shop does not say.</p>
            <p>A game that Steam does not know has no rating here.</p>
            <p>
              Earlier giveaways come from public records: Epic since 2018, Steam, GOG and Amazon Prime since 2022, phone games on Epic
              since 2025. For other shops we only know what we saw ourselves since December 2026.
            </p>
          </Section>

          <Section id="epic">
            <p>
              Our button opens Epic&apos;s own checkout with the game already in it. A switch below it adds the other free Epic games to
              the same order.
            </p>
            <p>
              You sign in at Epic, never here. Epic shows the total before you confirm, and it should say{" "}
              <span className="condensed inline-block rounded-sm bg-label px-1.5 pt-0.5 text-[1.2em] leading-tight text-label-ink">0</span>.
            </p>
            <p>Epic refuses an order with a game you already own, so tick what you have first.</p>
            {config.egdataKey ? (
              <p>
                Epic does not sell every game in every country. We go by the country your connection comes from, and you can change it
                next to the button. It stays in your browser.
              </p>
            ) : null}
            <p>
              {config.egdataKey
                ? "Phone games work the same way, also from a computer."
                : "Phone games open on Epic's own page, one for Android and one for iPhone. Press Get there, also from a computer."}{" "}
              Afterwards you install them from the Epic Games app on your phone.
            </p>
          </Section>

          <Section id="data">
            <p className="font-semibold">You can use everything here without an account. What you tick stays in your browser.</p>
            <p>
              If you sign in, or press I have it in the Telegram bot, we store your list, the name and number that Telegram or Steam
              gives us{mailReady() ? ", or your email address" : ""}, and when you were last here. For alerts we also store where to
              send them and what you chose. Nothing else. No tracking, no ads, and we never see your shop passwords.
            </p>
            <p>
              You can delete it all on the page{" "}
              <Link href="/mine" className={link}>
                Your games
              </Link>
              .
            </p>
          </Section>
        </div>
      </Page>
      <Footer />
    </>
  );
}
