import { describe, expect, it } from "vitest";
import {
  diagnoseBottlenecks,
  parseCpuProfileHotspots,
  renderFlamegraphSvg,
  renderMarkdownComment,
  summarizeSamples,
} from "../../scripts/perf/flamegraph.ts";

describe("perf flamegraph & report helpers", () => {
  it("computes p50/p95/p99 latency stats accurately", () => {
    const s = summarizeSamples("GET /api/search", [10, 20, 30, 40, 50, 60, 70, 80, 90, 200], 150);
    expect(s.p50).toBe(50);
    expect(s.p95).toBe(200);
    expect(s.max).toBe(200);
    expect(s.budgetP95).toBe(150);
  });

  it("parses V8 .cpuprofile hotspots and renders an SVG flamegraph", () => {
    const hotspots = parseCpuProfileHotspots({
      startTime: 0,
      endTime: 100_000,
      nodes: [
        {
          id: 1,
          callFrame: {
            functionName: "normalizeSearchText",
            url: "/repo/apps/web/src/lib/doc-core.ts",
            lineNumber: 20,
          },
        },
        {
          id: 2,
          callFrame: {
            functionName: "layoutGraph",
            url: "/repo/apps/web/src/lib/graph-core.ts",
            lineNumber: 80,
          },
        },
      ],
      samples: [1, 1, 1, 2],
    });
    expect(hotspots[0]?.fn).toBe("normalizeSearchText");
    expect(hotspots[0]?.selfPct).toBe(75);
    const svg = renderFlamegraphSvg(hotspots);
    expect(svg).toContain("<svg");
    expect(svg).toContain("normalizeSearchText");
  });

  it("diagnoses bottlenecks and formats sticky PR markdown comment", () => {
    const report = {
      generatedAt: "2026-12-25T20:00:00Z",
      sha: "abcdef123456",
      api: [summarizeSamples("GET /api/search", [180, 210, 220], 150)],
      cpu: [summarizeSamples("layoutGraph", [12, 14, 15], 100)],
      browser: {
        dashboardDclMs: 420,
        dashboardLoadMs: 800,
        boardLoadMs: 1100,
        zoomStepAvgMs: 160,
        zoomStepMaxMs: 240,
        longTaskCount: 6,
        longTaskMaxMs: 180,
        docPreviewMs: 90,
        jsHeapMb: 120,
      },
      eventLoop: { p50Ms: 1.2, p99Ms: 18.4, maxMs: 32, rssMb: 210, heapUsedMb: 90 },
      hotspots: [
        {
          fn: "layoutGraph",
          file: "apps/web/src/lib/graph-core.ts:81",
          selfSamples: 30,
          selfMs: 42,
          selfPct: 60,
        },
      ],
      diagnoses: [] as string[],
    };
    report.diagnoses = diagnoseBottlenecks(report);
    const md = renderMarkdownComment(report);
    expect(md).toContain("<!-- sabbora-perf-report -->");
    expect(md).toContain("Slow **GET /api/search**");
    expect(md).toContain("Sluggish **zoom**");
    expect(md).toContain("layoutGraph");
  });
});
