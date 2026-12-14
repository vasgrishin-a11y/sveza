import { defineConfig } from "@playwright/test";
import chromium from "@sparticuz/chromium";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
let executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
let args: string[] = [];
let env: Record<string, string> = { ...process.env } as Record<string, string>;
if (!executablePath && process.platform === "linux") {
  executablePath = await chromium.executablePath();
  args = chromium.args;
  const dir = join(tmpdir(), "sveza-chromium-libs");
  if (!existsSync(join(dir, "lib", "libnspr4.so"))) {
    mkdirSync(dir, { recursive: true });
    execFileSync("tar", ["-xf", "-", "-C", dir], {
      input: brotliDecompressSync(
        readFileSync("node_modules/@sparticuz/chromium/bin/al2023.tar.br"),
      ),
    });
  }
  env.LD_LIBRARY_PATH =
    join(dir, "lib") + ":" + (process.env.LD_LIBRARY_PATH || "");
}
const productionBuild = process.env.TEST_BUILD === "1";
const localURL = productionBuild
  ? "http://localhost:4173/sveza/"
  : "http://localhost:5173";
export default defineConfig({
  testDir: "./tests/browser",
  timeout: 120000,
  workers: 1,
  // Startup checks must not inherit a long-lived Chromium process from the
  // planning suite. Project boundaries create fresh workers/browser fixtures;
  // the same error assertions still run against the same production assets.
  projects: [
    { name: "dashboard", testIgnore: "**/startup.spec.ts" },
    { name: "startup", testMatch: "**/startup.spec.ts" },
  ],
  use: {
    actionTimeout: 15000,
    baseURL: process.env.TEST_URL || localURL,
    viewport: { width: 1440, height: 1000 },
    headless: true,
    launchOptions: { executablePath, args, env },
  },
  webServer: process.env.TEST_URL
    ? undefined
    : {
        command: productionBuild
          ? "npm run serve -- --port 4173 --prefix /sveza/"
          : "npm run dev -- --port 5173",
        url: localURL,
        reuseExistingServer: !process.env.CI,
        timeout: 30000,
      },
  // Surface failures as check annotations even when CI log downloads are unavailable.
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
});
