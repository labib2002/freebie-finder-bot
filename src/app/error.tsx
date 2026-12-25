"use client";

import Link from "next/link";
import { Footer } from "../site/Chrome.tsx";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <>
    <main className="mx-auto max-w-6xl px-4 sm:px-6">
      <div className="max-w-xl py-16 sm:py-24">
        <h1 className="condensed text-[56px] leading-[0.95]">Something went wrong.</h1>
        <p className="mt-4 text-lg text-muted">The list could not be loaded just now. It usually works again after a moment.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={reset}
            className="min-h-11 rounded-sm bg-ink px-4 font-semibold text-page hover:bg-ink/85"
          >
            Try again
          </button>
          <Link href="/status" className="inline-flex min-h-11 items-center rounded-sm border border-line px-4 font-semibold">
            See the status page
          </Link>
        </div>
      </div>
    </main>
    <Footer egdata={false} />
    </>
  );
}
