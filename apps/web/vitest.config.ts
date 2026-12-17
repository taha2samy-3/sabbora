import { defineConfig } from "vitest/config";

// unit tests only; browser e2e lives in e2e/ and runs with Playwright (mise run e2e)
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
