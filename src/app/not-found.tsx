import Link from "next/link";
import { Footer, Page, TopBar } from "../site/Chrome.tsx";

export default function NotFound() {
  return (
    <>
      <TopBar />
      <Page>
        <div className="max-w-xl py-16 sm:py-24">
          <p className="condensed text-[96px] leading-none">404</p>
          <h1 className="mt-4 text-2xl font-bold">This page is not on the shelf.</h1>
          <p className="mt-3 text-lg text-muted">
            The giveaway may have been removed, or the link has a typo.
          </p>
          <Link
            href="/"
            className="mt-8 inline-flex min-h-11 items-center rounded-sm bg-ink px-4 font-semibold text-page hover:bg-ink/85"
          >
            See what is free right now
          </Link>
        </div>
      </Page>
      <Footer />
    </>
  );
}
