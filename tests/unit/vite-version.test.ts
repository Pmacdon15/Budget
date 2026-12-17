import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// GHSA-p4f5-76q4-ffq7: vite >=8.3.0 <8.3.7 has a dev-server RCE.
describe("vite dependency", () => {
  it("is pinned to a patched version in the lockfile", () => {
    const lock = readFileSync("bun.lock", "utf8");
    const match = lock.match(/"vite@(\d+)\.(\d+)\.(\d+)"/);
    expect(match).not.toBeNull();
    const [major, minor, patch] = (match as RegExpMatchArray)
      .slice(1)
      .map(Number);
    const vulnerable = major === 8 && minor === 3 && patch < 7;
    expect(vulnerable).toBe(false);
  });
});
