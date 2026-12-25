import type { MetadataRoute } from "next";
import { config } from "../config.ts";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: `${config.appUrl}/sitemap.xml`,
  };
}
