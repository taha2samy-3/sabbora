# 0046: Bases, Dual-Layer Graph, Book Mode, MCP Doc Tools, 4-Shard E2E & CI Performance Flamegraphs

- **Status:** Accepted
- **Date:** 2026-12-25
- **Plan:** [plan 0003](../plans/0003-docs-canvas-book-mode.md) (Phases 2 & 3) + CI observability

## Decision
- **Bases folder views (`Grid | Book | Table | Cards | Kanban`):** Backed purely by `scenes.properties` and `collections.view_mode` from migration `0009`. Inline status edits and Kanban drag-and-drop call `PATCH /api/scenes/[sceneId]/meta`.
- **Dual-Layer Knowledge Graph ("Local First, Global Second"):**
  - `LocalGraphWidget` (Depth 1/2 + **Unlinked Mentions**) inside Doc/Board sidebars for daily context.
  - Separate `/graph` observatory with **Orphans only**, **Tag**, and **Space** filters to avoid the hairball problem.
- **Book Mode:** `/books/[collectionId]` 3-column reader + `/books/[collectionId]/print` with `@media print` Arabic RTL CSS + `GET /api/books/[collectionId]/export` (`SUMMARY.md`).
- **MCP Doc & Book Authoring (`doc-tools.ts`):** 7 new tools (**69 total**) + `write_technical_book` prompt (**7 total**).
- **CI Parallelization:** Split Docker Compose `e2e` into 4 parallel matrix shards (`core-editor`, `collab-sharing`, `links-teams`, `mcp-docs`). Smoke tests and localhost port exposure checks run once in `core-editor`.
- **CI Performance, Flamegraph & Observability (`perf` job):**
  - Runs `e2e/perf.spec.ts` (API `p50/p95/p99`, 5× zoom at **4× CPU throttling**, long tasks, Doc Split preview ms, CDP `chrome-trace.json`).
  - Runs `scripts/perf/bench.ts` using built-in `node:inspector` CPU Profiler (`cpu-profile.cpuprofile`) + `monitorEventLoopDelay` + RSS/heap observability.
  - Generates standalone `perf-flamegraph.svg`, uploads `perf-artifacts`, and posts/updates one sticky Markdown report comment (`<!-- sabbora-perf-report -->`) on every PR with Top 10 hotspots and automated slowness diagnosis.
