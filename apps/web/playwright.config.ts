import { defineConfig } from "@playwright/test";

// E2E against the running stack (mise run up + mise run dev, or mise run up:all).
export default defineConfig({
  testDir: "e2e",
  testIgnore: process.env.PW_PERF ? [] : ["**/perf.spec.ts"],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.APP_URL ?? "http://sabbora.localhost",
    // system Chrome locally; CI installs Playwright's chromium (PW_CHANNEL unset there)
    channel: process.env.PW_CHANNEL ?? undefined,
    headless: true,
    viewport: { width: 1400, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  outputDir: "e2e/.results",
});
