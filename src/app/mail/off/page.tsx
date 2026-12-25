import type { Metadata } from "next";
import { Footer, Page, TopBar } from "../../../site/Chrome.tsx";
import { Stop } from "./Stop.tsx";

export const metadata: Metadata = {
  title: "Stop the emails",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function MailOff() {
  return (
    <>
      <TopBar />
      <Page>
        <div className="max-w-prose pt-10 pb-16 sm:pt-14">
          <Stop />
        </div>
      </Page>
      <Footer />
    </>
  );
}
