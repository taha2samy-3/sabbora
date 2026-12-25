import { describe, expect, it } from "vitest";
import {
  buildSummaryMd,
  filterGraph,
  type GraphEdge,
  type GraphNode,
  layoutGraph,
} from "./graph-core.ts";

const nodes: GraphNode[] = [
  {
    id: "a",
    title: "Root",
    kind: "doc",
    spaceId: "s1",
    status: "accepted",
    tags: ["keycloak/bff"],
    url: "/d/a",
  },
  {
    id: "b",
    title: "PKCE",
    kind: "board",
    spaceId: "s1",
    status: "draft",
    tags: ["keycloak/pkce"],
    url: "/s/b",
  },
  {
    id: "c",
    title: "Envoy",
    kind: "doc",
    spaceId: "s2",
    status: "accepted",
    tags: ["envoy"],
    url: "/d/c",
  },
  { id: "d", title: "Orphan", kind: "doc", spaceId: "s1", status: null, tags: [], url: "/d/d" },
];
const edges: GraphEdge[] = [
  { from: "a", to: "b", kind: "board" },
  { from: "b", to: "c", kind: "board" },
];

describe("graph-core", () => {
  it("detects orphans and filters by nested tags and BFS neighborhood depth", () => {
    const orphans = filterGraph(nodes, edges, { orphansOnly: true });
    expect(orphans.nodes.map((n) => n.id)).toEqual(["d"]);

    const tag = filterGraph(nodes, edges, { tag: "keycloak" });
    expect(tag.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);

    const local1 = filterGraph(nodes, edges, { focusId: "a", depth: 1 });
    expect(local1.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);

    const local2 = filterGraph(nodes, edges, { focusId: "a", depth: 2 });
    expect(local2.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("computes bounded deterministic coordinates and mdBook SUMMARY.md", () => {
    const pos = layoutGraph(nodes, edges, 800, 500);
    for (const p of pos.values()) {
      expect(p.x).toBeGreaterThanOrEqual(48);
      expect(p.x).toBeLessThanOrEqual(752);
      expect(p.y).toBeGreaterThanOrEqual(48);
      expect(p.y).toBeLessThanOrEqual(452);
    }
    const summary = buildSummaryMd("BFF Book", [
      { id: "doc1", title: "Intro", kind: "doc" },
      { id: "brd1", title: "Flow", kind: "board" },
    ]);
    expect(summary).toContain("# BFF Book");
    expect(summary).toContain("- [Intro](01-doc1.md)");
    expect(summary).toContain("- [Flow](02-brd1.board.md)");
  });
});
