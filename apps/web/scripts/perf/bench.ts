// Runs V8 CPU Profiler + Event-Loop observability + pure engine micro-benchmarks,
// merges optional browser/API timings from e2e/perf.spec.ts, and writes:
//   perf-out/cpu-profile.cpuprofile  (open in Chrome DevTools / speedscope.app)
//   perf-out/perf-flamegraph.svg     (standalone interactive SVG flamegraph)
//   perf-out/perf-report.json        (OTel-compatible summary)
//   perf-out/pr-comment.md           (posted as sticky PR comment in CI)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import inspector from "node:inspector";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { markdownToHtml } from "@sabbora/rich-blocks/markdown";
import {
  extractHeadings,
  extractTransclusions,
  normalizeSearchText,
} from "../../src/lib/doc-core.ts";
import {
  filterGraph,
  type GraphEdge,
  type GraphNode,
  layoutGraph,
} from "../../src/lib/graph-core.ts";
import { extractSearchDocs } from "../../src/lib/search-index.ts";
import {
  type BrowserMetrics,
  diagnoseBottlenecks,
  type LatencyStats,
  type PerfReport,
  parseCpuProfileHotspots,
  renderFlamegraphSvg,
  renderMarkdownComment,
  summarizeSamples,
} from "./flamegraph.ts";

const OUT_DIR = process.env.PERF_OUT_DIR ?? join(process.cwd(), "perf-out");
mkdirSync(OUT_DIR, { recursive: true });

function timeRuns(label: string, runs: number, fn: () => void, budgetP95: number): LatencyStats {
  const samples: number[] = [];
  // 2 warmup runs
  fn();
  fn();
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return summarizeSamples(label, samples, budgetP95);
}

// Realistic synthetic workloads (large Arabic/English docs, 250-node graph, 200-element board)
const sampleMd = Array.from(
  { length: 24 },
  (_, i) =>
    `## الفصل ${i + 1}: شَرْحُ الـ BFF و PKCE\nالـ Keycloak بيرجّع \`code\` مؤقت مدته 60 ثانية مع #keycloak/bff و ![[board:scn_demo${i}#frame=Flow]].\n\n\`\`\`ts\nexport const step${i} = (x: number) => x * 2;\n\`\`\`\n`,
).join("\n");

const sampleEls = Array.from({ length: 200 }, (_, i) => ({
  id: `el_${i}`,
  type: i % 3 === 0 ? "text" : "rectangle",
  text: `Service node ${i} خدمة ${i}`,
  isDeleted: false,
}));

const graphNodes: GraphNode[] = Array.from({ length: 180 }, (_, i) => ({
  id: `n_${i}`,
  title: `Item ${i}`,
  kind: i % 2 === 0 ? "doc" : "board",
  spaceId: "spc_1",
  status: i % 3 === 0 ? "accepted" : "draft",
  tags: i % 2 === 0 ? ["keycloak/bff"] : ["envoy"],
  url: i % 2 === 0 ? `/d/n_${i}` : `/s/n_${i}`,
}));
const graphEdges: GraphEdge[] = Array.from({ length: 240 }, (_, i) => ({
  from: `n_${i % 180}`,
  to: `n_${(i * 7 + 3) % 180}`,
  kind: "board",
}));

async function main() {
  const eld = monitorEventLoopDelay({ resolution: 10 });
  eld.enable();

  const session = new inspector.Session();
  session.connect();
  await new Promise<void>((res, rej) =>
    session.post("Profiler.enable", (err) => (err ? rej(err) : res())),
  );
  await new Promise<void>((res, rej) =>
    session.post("Profiler.start", (err) => (err ? rej(err) : res())),
  );

  const cpuStats: LatencyStats[] = [
    timeRuns("normalizeSearchText (large Arabic doc)", 40, () => normalizeSearchText(sampleMd), 15),
    timeRuns(
      "extractHeadings + transclusions",
      40,
      () => {
        extractHeadings(sampleMd);
        extractTransclusions(sampleMd);
      },
      20,
    ),
    timeRuns(
      "extractSearchDocs (200 elements)",
      40,
      () => extractSearchDocs("Arch", sampleEls),
      15,
    ),
    timeRuns(
      "markdownToHtml (24-section Arabic doc)",
      10,
      () => markdownToHtml(sampleMd, "auto"),
      120,
    ),
    timeRuns(
      "filterGraph + layoutGraph (180 nodes)",
      10,
      () => {
        const f = filterGraph(graphNodes, graphEdges, { tag: "keycloak" });
        layoutGraph(f.nodes, f.edges, 960, 600);
      },
      80,
    ),
  ];

  const profile = await new Promise<Record<string, unknown>>((res, rej) =>
    session.post("Profiler.stop", (err, data) =>
      err ? rej(err) : res(data.profile as unknown as Record<string, unknown>),
    ),
  );
  session.disconnect();
  eld.disable();

  const cpuPath = join(OUT_DIR, "cpu-profile.cpuprofile");
  writeFileSync(cpuPath, JSON.stringify(profile));

  let api: LatencyStats[] = [];
  let browser: BrowserMetrics | undefined;
  try {
    const raw = JSON.parse(readFileSync(join(OUT_DIR, "browser-bench.json"), "utf8")) as {
      api?: LatencyStats[];
      browser?: BrowserMetrics;
    };
    api = raw.api ?? [];
    browser = raw.browser;
  } catch {
    // browser bench optional when running CPU bench standalone
  }

  const mem = process.memoryUsage();
  const hotspots = parseCpuProfileHotspots(profile, 12);
  const report: PerfReport = {
    generatedAt: new Date().toISOString(),
    sha: process.env.GITHUB_SHA,
    api,
    cpu: cpuStats,
    browser,
    eventLoop: {
      p50Ms: Number((eld.percentile(50) / 1e6).toFixed(2)),
      p99Ms: Number((eld.percentile(99) / 1e6).toFixed(2)),
      maxMs: Number((eld.max / 1e6).toFixed(2)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
    },
    hotspots,
    diagnoses: [],
  };
  report.diagnoses = diagnoseBottlenecks(report);

  writeFileSync(join(OUT_DIR, "perf-report.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(OUT_DIR, "perf-flamegraph.svg"), renderFlamegraphSvg(hotspots));
  writeFileSync(join(OUT_DIR, "pr-comment.md"), renderMarkdownComment(report));
  console.log(renderMarkdownComment(report));
}

await main();
