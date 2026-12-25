import type { MetadataRoute } from "next";
import { SITE_NAME } from "../site/Chrome.tsx";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME,
    short_name: "Freebies",
    description: "Paid games you can keep for free right now.",
    start_url: "/",
    display: "standalone",
    background_color: "#F2F3F0",
    theme_color: "#F2F3F0",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
