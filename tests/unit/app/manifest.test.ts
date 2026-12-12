import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

const ROOT = path.resolve(__dirname, "../../..");
const APP_DIR = path.join(ROOT, "src/app");
const PUBLIC_DIR = path.join(ROOT, "public");

describe("web app manifest", () => {
  const m = manifest();

  it("installs as a standalone app that opens on the overview", () => {
    expect(m.name).toBe("Budget");
    expect(m.short_name).toBe("Budget");
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
  });

  it("uses icons that exist, including the sizes Android needs", () => {
    const icons = [
      ...(m.icons ?? []),
      ...(m.shortcuts ?? []).flatMap((s) => s.icons ?? []),
    ];
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      // Next serves app/icon.svg at /icon.svg and public/icons/* at /icons/*.
      const file = icon.src.slice(1);
      const exists =
        existsSync(path.join(APP_DIR, file)) ||
        existsSync(path.join(PUBLIC_DIR, file));
      expect(exists, icon.src).toBe(true);
    }
    const sizes = (m.icons ?? []).map((icon) => icon.sizes);
    expect(sizes).toEqual(
      expect.arrayContaining(["any", "192x192", "512x512"]),
    );
    expect((m.icons ?? []).some((icon) => icon.purpose === "maskable")).toBe(
      true,
    );
  });

  it("ships /favicon.ico as a static multi-size .ico, not a route", () => {
    // The Vercel dashboard and search engines fetch /favicon.ico directly.
    // A static file in app/ is a plain build asset (and gets a <link> tag);
    // a route handler at app/favicon.ico/route.ts is neither.
    const file = readFileSync(path.join(APP_DIR, "favicon.ico"));
    expect(file.readUInt16LE(0)).toBe(0);
    expect(file.readUInt16LE(2)).toBe(1);
    const sizes = Array.from({ length: file.readUInt16LE(4) }, (_, i) =>
      file.readUInt8(6 + 16 * i),
    );
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48]));
  });

  it("matches the favicon: icon.svg has no dark-mode variant", () => {
    const svg = readFileSync(path.join(APP_DIR, "icon.svg"), "utf8");
    expect(svg).not.toContain("prefers-color-scheme");
  });

  it("has shortcuts to signed-in pages that exist", () => {
    const shortcuts = m.shortcuts ?? [];
    expect(shortcuts.map((s) => s.url)).toContain("/expenses");
    for (const shortcut of shortcuts) {
      const page = path.join(APP_DIR, "(app)", shortcut.url, "page.tsx");
      expect(existsSync(page), `${shortcut.url} has no page`).toBe(true);
    }
  });

  it("ships no service worker, so nothing signed-in is cached offline", () => {
    expect(m).not.toHaveProperty("serviceworker");
    const files = existsSync(PUBLIC_DIR) ? readdirSync(PUBLIC_DIR) : [];
    expect(files.filter((f) => /^(sw|service-worker).*\.js$/.test(f))).toEqual(
      [],
    );
  });
});
