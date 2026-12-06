import type { MetadataRoute } from "next";

/**
 * Web app manifest, served at /manifest.webmanifest, so Budget can be
 * installed to the home screen and open like an app. Every icon (this
 * manifest's, the tab favicon, /favicon.ico and apple-icon.png) is rendered
 * from the same app/icon.svg artwork, so the installed app and the browser
 * tab show the same mark. There is deliberately no service
 * worker: nothing signed-in or financial is cached offline.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Budget",
    short_name: "Budget",
    description:
      "Monthly budget: fixed bills, take-home pay, spending and reports.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    categories: ["finance", "productivity"],
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Scan a receipt",
        short_name: "Scan",
        description: "Open Spending to scan a receipt or add an expense.",
        url: "/expenses",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        ],
      },
      {
        name: "Monthly report",
        short_name: "Report",
        url: "/report",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        ],
      },
    ],
  };
}
