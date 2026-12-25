import type { MetadataRoute } from "next";
import { SITE_NAME } from "../site/Chrome.tsx";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: SITE_NAME,
    short_name: "Freebies",
    description: "Paid games you can keep for free right now.",
    start_url: "/",
    display: "standalone",
    background_color: "#F2F3F0",
    theme_color: "#F2F3F0",
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    shortcuts: [{ name: "Your games", url: "/mine", icons: [{ src: "/icons/192", sizes: "192x192", type: "image/png" }] }],
  };
}
