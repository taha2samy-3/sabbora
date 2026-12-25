// Browser + API Performance Benchmark & Chrome Trace Flamegraph (runs only when PW_PERF=1).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { summarizeSamples } from "../scripts/perf/flamegraph.ts";
import { loginAs } from "./helpers.ts";

const OUT_DIR = process.env.PERF_OUT_DIR ?? join(process.cwd(), "perf-out");
mkdirSync(OUT_DIR, { recursive: true });

test("perf: API latency, 4x CPU zoom trace (BUG-9), and Doc Split preview", async ({
  page,
  context,
}) => {
  await loginAs(page, "alice");

  // 1. Dashboard navigation timings
  const dashNav = await page.evaluate(() => {
    const n = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    return {
      dcl: Math.round(n?.domContentLoadedEventEnd ?? 0),
      load: Math.round(n?.loadEventEnd ?? 0),
    };
  });

  // 2. Create a Board and measure mount
  const tBoard = Date.now();
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  await expect(page.getByTestId("save-status")).toBeVisible();
  const boardLoadMs = Date.now() - tBoard;
  const boardId = page.url().split("/s/")[1]?.split(/[?#]/)[0] ?? "";

  // 3. Measure 5x zoom clicks under 4x CPU throttling + capture CDP Chrome Trace flamegraph
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.evaluate(() => {
    (window as unknown as { __longTasks: number[] }).__longTasks = [];
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        (window as unknown as { __longTasks: number[] }).__longTasks.push(e.duration);
      }
    });
    obs.observe({ entryTypes: ["longtask"] });
  });

  const traceEvents: unknown[] = [];
  cdp.on("Tracing.dataCollected", (e: { value?: unknown[] }) => {
    if (e.value) traceEvents.push(...e.value);
  });
  const traceDone = new Promise<void>((res) => cdp.once("Tracing.tracingComplete", () => res()));
  await cdp.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,v8.execute",
    transferMode: "ReportEvents",
  });

  // Measure both Playwright click wall time AND in-page rAF zoom frame time under 4x CPU throttle.
  const zoomSteps: number[] = [];
  const zoomRafMs: number[] = [];
  const zoomIn = page.locator(".excalidraw .zoom-button").nth(1);
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const rafPromise = page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const s = performance.now();
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - s)));
        }),
    );
    if (await zoomIn.isVisible().catch(() => false)) {
      await zoomIn.click();
    } else {
      await page.keyboard.press("Control+=");
    }
    zoomRafMs.push(Math.round(await rafPromise));
    await page.waitForTimeout(120);
    zoomSteps.push(Date.now() - t0 - 120);
  }
  await cdp.send("Tracing.end");
  await traceDone;
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  writeFileSync(join(OUT_DIR, "chrome-trace.json"), JSON.stringify({ traceEvents }));

  const perfSnap = await page.evaluate(() => {
    const lt = (window as unknown as { __longTasks?: number[] }).__longTasks ?? [];
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return {
      longTaskCount: lt.length,
      longTaskMaxMs: Math.round(lt.length ? Math.max(...lt) : 0),
      jsHeapMb: Number(((mem?.usedJSHeapSize ?? 0) / (1024 * 1024)).toFixed(1)),
    };
  });

  // 4. Create a Doc & measure Split preview render
  await page.goto("/");
  await page.getByTestId("templates-menu").click();
  await page.getByTestId("new-doc-button").click();
  await page.waitForURL(/\/d\/scn_/);
  const docId = page.url().split("/d/")[1]?.split(/[?#]/)[0] ?? "";
  const tDoc = Date.now();
  await expect(page.getByTestId("doc-preview")).toBeVisible();
  const docPreviewMs = Date.now() - tDoc;

  // 5. Measure authenticated API p50 / p95 / p99 latencies
  const benchGet = async (label: string, path: string, runs: number, budgetP95: number) => {
    const samples: number[] = [];
    for (let i = 0; i < runs; i++) {
      const t0 = Date.now();
      const res = await page.request.get(path);
      samples.push(Date.now() - t0);
      expect(res.ok(), `${path} returned ${res.status()}`).toBe(true);
    }
    return summarizeSamples(label, samples, budgetP95);
  };
  const api = [
    await benchGet("GET /api/health", "/api/health", 15, 50),
    await benchGet("GET /api/search (English)", "/api/search?q=architecture", 12, 180),
    await benchGet("GET /api/search (Arabic normalized)", "/api/search?q=معماريه", 12, 220),
    await benchGet("GET /api/graph", "/api/graph", 12, 250),
    await benchGet("GET /api/scenes/[id]", `/api/scenes/${boardId}`, 12, 150),
    await benchGet("GET /api/docs/[id]", `/api/docs/${docId}`, 12, 150),
  ];

  // Prefer in-page rAF timing (excludes Playwright click IPC) for the zoom budget tracker.
  const avgZoom = Math.round(
    zoomRafMs.reduce((a, b) => a + Math.max(0, b), 0) / Math.max(1, zoomRafMs.length),
  );
  const maxZoom = Math.round(Math.max(0, ...zoomRafMs));
  const avgClickZoom = Math.round(
    zoomSteps.reduce((a, b) => a + Math.max(0, b), 0) / Math.max(1, zoomSteps.length),
  );

  writeFileSync(
    join(OUT_DIR, "browser-bench.json"),
    JSON.stringify(
      {
        api,
        browser: {
          dashboardDclMs: dashNav.dcl,
          dashboardLoadMs: dashNav.load,
          boardLoadMs,
          zoomStepAvgMs: avgZoom,
          zoomStepMaxMs: maxZoom,
          zoomClickAvgMs: avgClickZoom,
          longTaskCount: perfSnap.longTaskCount,
          longTaskMaxMs: perfSnap.longTaskMaxMs,
          docPreviewMs,
          jsHeapMb: perfSnap.jsHeapMb,
        },
      },
      null,
      2,
    ),
  );
});
