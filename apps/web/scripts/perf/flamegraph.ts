// Pure V8 .cpuprofile parser, SVG flamegraph generator, latency stats, bottleneck diagnosis,
// and GitHub PR comment formatter. Zero external dependencies.

export type LatencyStats = {
  label: string;
  samples: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  avg: number;
  budgetP95?: number;
};

export type Hotspot = {
  fn: string;
  file: string;
  selfSamples: number;
  selfMs: number;
  selfPct: number;
};

export type BrowserMetrics = {
  dashboardDclMs: number;
  dashboardLoadMs: number;
  boardLoadMs: number;
  zoomStepAvgMs: number;
  zoomStepMaxMs: number;
  longTaskCount: number;
  longTaskMaxMs: number;
  docPreviewMs: number;
  jsHeapMb: number;
};

export type PerfReport = {
  generatedAt: string;
  sha?: string;
  api: LatencyStats[];
  cpu: LatencyStats[];
  browser?: BrowserMetrics;
  eventLoop: { p50Ms: number; p99Ms: number; maxMs: number; rssMb: number; heapUsedMb: number };
  hotspots: Hotspot[];
  diagnoses: string[];
};

const percentile = (sorted: number[], p: number): number => {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(1));
};

export function summarizeSamples(
  label: string,
  values: number[],
  budgetP95?: number,
): LatencyStats {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    label,
    samples: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Number((sorted.at(-1) ?? 0).toFixed(1)),
    avg: Number((sorted.length ? sum / sorted.length : 0).toFixed(1)),
    ...(budgetP95 !== undefined ? { budgetP95 } : {}),
  };
}

type CpuNode = {
  id: number;
  callFrame?: { functionName?: string; url?: string; lineNumber?: number };
  hitCount?: number;
  children?: number[];
};
type CpuProfile = {
  nodes?: CpuNode[];
  startTime?: number;
  endTime?: number;
  samples?: number[];
  timeDeltas?: number[];
};

const shortFile = (url: string | undefined, line?: number) => {
  if (!url) return "(native)";
  const clean = url.replace(/^file:\/\//, "").replace(/^.*\/(apps|packages)\//, "$1/");
  return line !== undefined && line >= 0 ? `${clean}:${line + 1}` : clean;
};

/** Parse V8 Inspector `.cpuprofile` into top self-time hotspots. */
export function parseCpuProfileHotspots(profile: CpuProfile, top = 12): Hotspot[] {
  const nodes = profile.nodes ?? [];
  const totalUs = Math.max(1, (profile.endTime ?? 1) - (profile.startTime ?? 0));
  const hitMap = new Map<number, number>();
  if (profile.samples?.length) {
    for (const id of profile.samples) hitMap.set(id, (hitMap.get(id) ?? 0) + 1);
  } else {
    for (const n of nodes) if (n.hitCount) hitMap.set(n.id, n.hitCount);
  }
  const totalSamples = Math.max(
    1,
    [...hitMap.values()].reduce((a, b) => a + b, 0),
  );
  const byKey = new Map<string, Hotspot>();

  for (const n of nodes) {
    const hits = hitMap.get(n.id) ?? 0;
    if (!hits) continue;
    const fn = n.callFrame?.functionName || "(anonymous)";
    const file = shortFile(n.callFrame?.url, n.callFrame?.lineNumber);
    const key = `${fn}@${file}`;
    const prev = byKey.get(key);
    const selfMs = (hits / totalSamples) * (totalUs / 1000);
    if (prev) {
      prev.selfSamples += hits;
      prev.selfMs += selfMs;
    } else {
      byKey.set(key, { fn, file, selfSamples: hits, selfMs, selfPct: 0 });
    }
  }
  const list = [...byKey.values()].map((h) => ({
    ...h,
    selfMs: Number(h.selfMs.toFixed(1)),
    selfPct: Number(((h.selfSamples / totalSamples) * 100).toFixed(1)),
  }));
  list.sort((a, b) => b.selfSamples - a.selfSamples);
  return list.slice(0, top);
}

const escXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Render a standalone interactive SVG flamegraph (hover tooltips, warm flame palette). */
export function renderFlamegraphSvg(hotspots: Hotspot[], width = 1100): string {
  const rowH = 26;
  const pad = 20;
  const headerH = 54;
  const totalSamples = Math.max(
    1,
    hotspots.reduce((a, h) => a + h.selfSamples, 0),
  );
  const height = headerH + Math.max(1, hotspots.length) * (rowH + 6) + pad;
  const colors = ["#c92a2a", "#d9480f", "#e8590c", "#f08c00", "#f59f00", "#fab005"];

  const rows: string[] = [];
  let y = headerH;
  hotspots.forEach((h, idx) => {
    const barW = Math.max(6, Math.round((h.selfSamples / totalSamples) * (width - pad * 2 - 260)));
    const color = colors[Math.min(colors.length - 1, idx)] ?? "#f08c00";
    const label = `${h.fn} (${h.file}) — ${h.selfMs} ms (${h.selfPct}%)`;
    rows.push(
      `<g><title>${escXml(label)}</title>` +
        `<rect x="${pad}" y="${y}" width="${barW}" height="${rowH}" rx="4" fill="${color}" fill-opacity="0.9"/>` +
        `<text x="${pad + barW + 10}" y="${y + 17}" font-family="ui-monospace,Menlo,monospace" font-size="11" fill="#212529">${escXml(h.fn.slice(0, 32))} · ${h.selfMs}ms (${h.selfPct}%)</text>` +
        `<text x="${width - pad}" y="${y + 17}" text-anchor="end" font-family="ui-monospace,Menlo,monospace" font-size="10" fill="#868e96">${escXml(h.file.slice(-46))}</text>` +
        `</g>`,
    );
    y += rowH + 6;
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%">`,
    `<rect width="${width}" height="${height}" fill="#fffdf9"/>`,
    `<text x="${pad}" y="26" font-family="Segoe UI,system-ui,sans-serif" font-size="15" font-weight="700" fill="#212529">Sabbora CI CPU Flamegraph (Top Self-Time Hotspots)</text>`,
    `<text x="${pad}" y="42" font-family="Segoe UI,system-ui,sans-serif" font-size="11" fill="#6c757d">Open cpu-profile.cpuprofile in Chrome DevTools / speedscope.app for full interactive call stacks</text>`,
    ...rows,
    `</svg>`,
  ].join("\n");
}

/** Automatically surface probable root causes when any budget is exceeded. */
export function diagnoseBottlenecks(report: PerfReport): string[] {
  const notes: string[] = [];
  for (const s of [...report.api, ...report.cpu]) {
    if (s.budgetP95 !== undefined && s.p95 > s.budgetP95) {
      notes.push(
        `Slow **${s.label}**: p95 \`${s.p95}ms\` exceeds budget \`${s.budgetP95}ms\`. Check DB query plan, N+1 calls, or top flamegraph hotspot below.`,
      );
    }
  }
  const b = report.browser;
  if (b) {
    if (b.zoomStepAvgMs > 120) {
      notes.push(
        `Sluggish **zoom** (4x CPU): avg \`${b.zoomStepAvgMs}ms\`/step (max \`${b.zoomStepMaxMs}ms\`). Suspect SVG re-rasterization or large block proxy threshold (BUG-9).`,
      );
    }
    if (b.longTaskCount >= 5) {
      notes.push(
        `High **main-thread blocking**: \`${b.longTaskCount}\` long tasks >50ms (max \`${b.longTaskMaxMs}ms\`). Inspect \`chrome-trace.json\` in Perfetto / DevTools.`,
      );
    }
    if (b.docPreviewMs > 250) {
      notes.push(
        `Slow **Doc Split preview**: \`${b.docPreviewMs}ms\`. Check Mermaid hydration or synchronous \`markdownToHtml\` parsing.`,
      );
    }
    if (b.jsHeapMb > 450) {
      notes.push(
        `High **browser JS heap**: \`${b.jsHeapMb} MB\`. Check Excalidraw/LRU file cache eviction.`,
      );
    }
  }
  if (report.eventLoop.p99Ms > 50) {
    notes.push(
      `High **Node event-loop lag**: p99 \`${report.eventLoop.p99Ms}ms\`. CPU-bound work is blocking requests — offload to \`apps/worker\`.`,
    );
  }
  if (report.eventLoop.rssMb > 650) {
    notes.push(`High **Node RSS memory**: \`${report.eventLoop.rssMb} MB\`.`);
  }
  if (!notes.length)
    notes.push("All measured API, CPU, browser, and event-loop budgets are healthy.");
  return notes;
}

/** Build sticky Markdown comment posted by GitHub Actions on every PR. */
export function renderMarkdownComment(report: PerfReport): string {
  const hasWarn = report.diagnoses.some((d) => !d.startsWith("All measured"));
  const badge = hasWarn ? "⚠️ **Bottlenecks detected**" : "✅ **Within performance budgets**";
  const row = (s: LatencyStats) => {
    const ok = s.budgetP95 === undefined || s.p95 <= s.budgetP95;
    return `| \`${s.label}\` | ${s.p50} ms | ${s.p95} ms | ${s.p99} ms | ${s.max} ms | ${s.budgetP95 ? `${s.budgetP95} ms` : "—"} | ${ok ? "✅" : "⚠️"} |`;
  };

  const lines = [
    "<!-- sabbora-perf-report -->",
    "## Sabbora Performance, Flamegraph & Observability Report",
    "",
    `${badge} · Commit: \`${report.sha?.slice(0, 7) ?? "local"}\` · Generated: ${report.generatedAt}`,
    "",
    "### API Latency (Live Compose Stack)",
    "| Endpoint | p50 | p95 | p99 | max | Budget p95 | Status |",
    "|---|---:|---:|---:|---:|---:|:---:|",
    ...(report.api.length
      ? report.api.map(row)
      : ["| *(no API samples)* | — | — | — | — | — | — |"]),
    "",
    "### Pure Engine / CPU Micro-Benchmarks",
    "| Operation | p50 | p95 | p99 | max | Budget p95 | Status |",
    "|---|---:|---:|---:|---:|---:|:---:|",
    ...report.cpu.map(row),
  ];

  if (report.browser) {
    const b = report.browser;
    lines.push(
      "",
      "### Browser / Whiteboard (Chromium, 4x CPU throttle on zoom)",
      "| Metric | Value | Note |",
      "|---|---:|---|",
      `| Dashboard DOMContentLoaded / Load | ${b.dashboardDclMs} / ${b.dashboardLoadMs} ms | First visit |`,
      `| Board Load | ${b.boardLoadMs} ms | Excalidraw mount |`,
      `| 5× Zoom Step (avg / max) | ${b.zoomStepAvgMs} / ${b.zoomStepMaxMs} ms | BUG-9 tracker (budget <= 120ms avg) |`,
      `| Long Tasks > 50 ms (count / max) | ${b.longTaskCount} / ${b.longTaskMaxMs} ms | Main-thread stalls |`,
      `| Doc Split Preview Render | ${b.docPreviewMs} ms | /d/[id] live preview |`,
      `| Browser JS Heap | ${b.jsHeapMb} MB | Used heap |`,
    );
  }

  lines.push(
    "",
    "### Server Observability (Node Runtime)",
    `- **Event loop delay:** p50 \`${report.eventLoop.p50Ms} ms\` · p99 \`${report.eventLoop.p99Ms} ms\` · max \`${report.eventLoop.maxMs} ms\``,
    `- **Memory:** RSS \`${report.eventLoop.rssMb} MB\` · Heap used \`${report.eventLoop.heapUsedMb} MB\``,
    "",
    "### Top CPU Flamegraph Hotspots",
    "| # | Function | Location | Self Time | Self % |",
    "|---:|---|---|---:|---:|",
    ...report.hotspots
      .slice(0, 10)
      .map((h, i) => `| ${i + 1} | \`${h.fn}\` | \`${h.file}\` | ${h.selfMs} ms | ${h.selfPct}% |`),
    "",
    "### Diagnosis (Where Slowness Comes From)",
    ...report.diagnoses.map((d) => `- ${d}`),
    "",
    "> **Flamegraph artifacts:** Download `perf-artifacts` from this workflow run for `perf-flamegraph.svg`, `cpu-profile.cpuprofile` (open in Chrome DevTools / speedscope.app), `chrome-trace.json` (open in Perfetto / DevTools Performance tab), and `perf-report.json`.",
  );
  return lines.join("\n");
}
