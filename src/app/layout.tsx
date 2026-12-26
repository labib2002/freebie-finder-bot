import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import type { ReactNode } from "react";
import { config } from "../config.ts";
import { SITE_NAME } from "../site/Chrome.tsx";
import { LogoShapes } from "../site/StoreLogo.tsx";
import "./globals.css";

const archivo = Archivo({
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});

const description = "Paid games you can keep for free right now, best first, with how long each one has left.";

export const metadata: Metadata = {
  metadataBase: new URL(config.appUrl),
  title: { default: `${SITE_NAME}: free games to keep right now`, template: `%s | ${SITE_NAME}` },
  description,
  applicationName: SITE_NAME,
  openGraph: { type: "website", siteName: SITE_NAME, description, locale: "en_GB" },
  twitter: { card: "summary_large_image" },
  alternates: {
    types: { "application/rss+xml": "/feed.xml" },
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F2F3F0" },
    { media: "(prefers-color-scheme: dark)", color: "#0F1113" },
  ],
  colorScheme: "light dark",
};

/** Runs before anything is painted. The size of a screen or a touch panel says nothing: many laptops have one. */
const MARK_PHONES = `if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)) document.documentElement.dataset.phone = "";`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: MARK_PHONES }} />
      </head>
      <body className="font-sans antialiased">
        <LogoShapes />
        {children}
      </body>
    </html>
  );
}
