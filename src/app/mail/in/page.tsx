import type { Metadata } from "next";
import { Footer, Page, TopBar } from "../../../site/Chrome.tsx";
import { Continue } from "./Continue.tsx";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function MailIn() {
  return (
    <>
      <TopBar />
      <Page>
        <div className="max-w-prose pt-10 pb-16 sm:pt-14">
          <Continue />
        </div>
      </Page>
      <Footer />
    </>
  );
}
