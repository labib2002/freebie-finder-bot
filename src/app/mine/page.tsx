import type { Metadata } from "next";
import { mailReady } from "../../outlets/email.ts";
import { Footer, Page, TopBar } from "../../site/Chrome.tsx";
import { MyGames } from "../../site/MyGames.tsx";

export const metadata: Metadata = {
  title: "Your games",
  description: "The games you already have, kept in this browser or in your account.",
  robots: { index: false, follow: true },
};

export default function MinePage() {
  return (
    <>
      <TopBar />
      <Page>
        <MyGames mail={mailReady()} />
      </Page>
      <Footer />
    </>
  );
}
