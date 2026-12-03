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
export default defineConfig({
  testDir: "./tests/browser",
  timeout: 120000,
  workers: 1,
  use: {
    baseURL: process.env.TEST_URL || "http://localhost:5173",
    viewport: { width: 1440, height: 1000 },
    headless: true,
    launchOptions: { executablePath, args, env },
  },
  webServer: process.env.TEST_URL
    ? undefined
    : {
        command: "npm run dev -- --port 5173",
        url: "http://localhost:5173",
        reuseExistingServer: true,
        timeout: 30000,
      },
  reporter: "list",
});
