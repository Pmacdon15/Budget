import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/site";

/**
 * Served at /sitemap.xml. Everything else is behind sign-in, so the public
 * site is the homepage (signed-out "/" renders /welcome), the sign-up page,
 * the AI connector guide and the privacy policy.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  return [
    { url: `${origin}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${origin}/sign-up`, changeFrequency: "yearly", priority: 0.5 },
    { url: `${origin}/mcp`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${origin}/privacy`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
