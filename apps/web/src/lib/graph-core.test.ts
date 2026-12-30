import { describe, expect, it } from "vitest";
import {
  buildSummaryMd,
  createForceSim,
  DEFAULT_FORCES,
  filterGraph,
  fitViewBox,
  type GraphEdge,
  type GraphNode,
  groupColorFor,
  labelOpacity,
  layoutGraph,
  matchesGroupQuery,
  normalizeDisplay,
  normalizeForces,
  normalizeGroups,
  reheatForceSim,
  setSimRadii,
  settleForceSim,
  simPositions,
  stepForceSim,
  withTagNodes,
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

describe("force simulation", () => {
  const C = { x: 400, y: 300 };
  const dist = (p: Map<string, { x: number; y: number }>, a: string, b: string) => {
    const pa = p.get(a) as { x: number; y: number };
    const pb = p.get(b) as { x: number; y: number };
    return Math.hypot(pa.x - pb.x, pa.y - pb.y);
  };

  it("normalizes untrusted settings and clamps to limits", () => {
    expect(normalizeForces(null)).toEqual(DEFAULT_FORCES);
    expect(normalizeForces("x")).toEqual(DEFAULT_FORCES);
    const n = normalizeForces({ repel: 99, linkDistance: -4, linkForce: "a", center: Number.NaN });
    expect(n.repel).toBe(5);
    expect(n.linkDistance).toBe(30);
    expect(n.linkForce).toBe(DEFAULT_FORCES.linkForce);
    expect(n.center).toBe(DEFAULT_FORCES.center);
  });

  it("dedupes edges and drops self-loops and dangling edges", () => {
    const sim = createForceSim(
      [{ id: "a" }, { id: "b" }],
      [
        { from: "a", to: "b", kind: "link" },
        { from: "b", to: "a", kind: "link" },
        { from: "a", to: "a", kind: "link" },
        { from: "a", to: "zz", kind: "link" },
      ],
      new Map(),
      C,
    );
    expect(sim.edgeU.length).toBe(1);
  });

  it("settles a linked pair near the configured link distance", () => {
    for (const linkDistance of [60, 180]) {
      const sim = createForceSim(
        [{ id: "a" }, { id: "b" }],
        [{ from: "a", to: "b", kind: "link" }],
        new Map([
          ["a", { x: 390, y: 300 }],
          ["b", { x: 410, y: 300 }],
        ]),
        C,
      );
      const forces = { ...DEFAULT_FORCES, repel: 0, center: 0, linkForce: 1, linkDistance };
      settleForceSim(sim, forces, C, 600);
      expect(Math.abs(dist(simPositions(sim), "a", "b") - linkDistance)).toBeLessThan(
        linkDistance * 0.15,
      );
    }
  });

  it("stronger repel pushes unlinked nodes further apart", () => {
    const run = (repel: number) => {
      const sim = createForceSim(
        [{ id: "a" }, { id: "b" }],
        [],
        new Map([
          ["a", { x: 395, y: 300 }],
          ["b", { x: 405, y: 300 }],
        ]),
        C,
      );
      settleForceSim(sim, { ...DEFAULT_FORCES, repel, center: 0.3 }, C, 400);
      return dist(simPositions(sim), "a", "b");
    };
    expect(run(4)).toBeGreaterThan(run(0.5));
  });

  it("never moves a pinned (dragged) node and its neighbour follows it", () => {
    const sim = createForceSim(
      [{ id: "a" }, { id: "b" }],
      [{ from: "a", to: "b", kind: "link" }],
      new Map([
        ["a", { x: 400, y: 300 }],
        ["b", { x: 480, y: 300 }],
      ]),
      C,
    );
    const ia = sim.index.get("a") as number;
    sim.fixed[ia] = 1;
    sim.x[ia] = 100;
    sim.y[ia] = 100;
    sim.alphaTarget = 0.3;
    reheatForceSim(sim);
    for (let t = 0; t < 200; t++) stepForceSim(sim, DEFAULT_FORCES, C);
    const p = simPositions(sim);
    expect(p.get("a")).toEqual({ x: 100, y: 100 });
    expect(dist(p, "a", "b")).toBeLessThan(200);
  });

  it("cools down and stops when not dragged", () => {
    const sim = createForceSim([{ id: "a" }, { id: "b" }, { id: "c" }], [], new Map(), C);
    let ticks = 0;
    while (stepForceSim(sim, DEFAULT_FORCES, C) && ticks < 5000) ticks++;
    expect(ticks).toBeLessThan(5000);
    expect(stepForceSim(sim, DEFAULT_FORCES, C)).toBe(false);
  });
});

describe("fitViewBox", () => {
  it("frames all points with padding and centres them", () => {
    const v = fitViewBox(
      [
        { x: -500, y: -100 },
        { x: 1500, y: 700 },
      ],
      960,
      600,
      60,
    );
    // width 2120 vs height 920: width-bound.
    expect(v.zoom).toBeCloseTo(960 / 2120, 5);
    expect(v.x + 960 / v.zoom / 2).toBeCloseTo(500, 5);
    expect(v.y + 600 / v.zoom / 2).toBeCloseTo(300, 5);
  });

  it("does not zoom past the max for tiny graphs and handles empty input", () => {
    expect(fitViewBox([{ x: 10, y: 10 }], 960, 600).zoom).toBe(1.5);
    expect(fitViewBox([], 960, 600)).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe("collision", () => {
  it("separates two coincident big nodes by at least their radii", () => {
    const C = { x: 0, y: 0 };
    const sim = createForceSim(
      [{ id: "a" }, { id: "b" }],
      [],
      new Map([
        ["a", { x: 0, y: 0 }],
        ["b", { x: 1, y: 0 }],
      ]),
      C,
    );
    setSimRadii(sim, () => 30);
    settleForceSim(sim, { ...DEFAULT_FORCES, repel: 0, center: 1 }, C, 600);
    const d = Math.hypot(
      (sim.x[0] as number) - (sim.x[1] as number),
      (sim.y[0] as number) - (sim.y[1] as number),
    );
    expect(d).toBeGreaterThan(55);
  });
});

describe("graph settings", () => {
  it("adds one node per tag and links each tagged note", () => {
    const { nodes: vn, edges: ve } = withTagNodes(
      [
        { ...nodes[0], tags: ["x", "y"], orphan: true } as GraphNode,
        { ...nodes[1], tags: ["x"] } as GraphNode,
        { ...nodes[3], tags: [], orphan: true } as GraphNode,
      ],
      [],
    );
    const tagNodes = vn.filter((n) => n.kind === "tag");
    expect(tagNodes.map((n) => [n.title, n.degree])).toEqual([
      ["#x", 2],
      ["#y", 1],
    ]);
    expect(ve.filter((e) => e.kind === "tag")).toHaveLength(3);
    expect(vn.find((n) => n.id === "a")?.orphan).toBe(false);
    expect(vn.find((n) => n.id === "d")?.orphan).toBe(true);
  });

  it("matches group queries like Obsidian (tags nested, kind, status, title)", () => {
    const n = {
      title: "Keycloak PKCE",
      tags: ["auth/keycloak"],
      kind: "doc" as const,
      status: "Draft",
    };
    expect(matchesGroupQuery(n, "#auth")).toBe(true);
    expect(matchesGroupQuery(n, "tag:auth/keycloak")).toBe(true);
    expect(matchesGroupQuery(n, "#aut")).toBe(false);
    expect(matchesGroupQuery(n, "kind:doc")).toBe(true);
    expect(matchesGroupQuery(n, "kind:board")).toBe(false);
    expect(matchesGroupQuery(n, "status:draft")).toBe(true);
    expect(matchesGroupQuery(n, "pkce")).toBe(true);
    expect(matchesGroupQuery(n, "  ")).toBe(false);
    expect(
      groupColorFor(n, [
        { query: "#other", color: "#111111" },
        { query: "#auth", color: "#222222" },
        { query: "pkce", color: "#333333" },
      ]),
    ).toBe("#222222");
    expect(groupColorFor(n, [])).toBeNull();
  });

  it("normalizes stored groups and display settings", () => {
    expect(normalizeGroups("x")).toEqual([]);
    expect(
      normalizeGroups([{ query: "#a", color: "#ABCDEF" }, { query: "#b", color: "red" }, null]),
    ).toEqual([{ query: "#a", color: "#abcdef" }]);
    expect(normalizeDisplay({ arrows: true, textFade: 9, linkThickness: "x" })).toEqual({
      arrows: true,
      textFade: 2,
      linkThickness: 1,
      showTags: false,
    });
  });

  it("fades labels below the zoom threshold", () => {
    expect(labelOpacity(0.3, 0)).toBe(1);
    expect(labelOpacity(1, 0.5)).toBe(1);
    expect(labelOpacity(0.5, 0.5)).toBe(1);
    expect(labelOpacity(0.2, 0.5)).toBeCloseTo(0, 5);
    expect(labelOpacity(0.35, 0.5)).toBeCloseTo(0.5, 5);
  });
});
