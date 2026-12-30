// Pure Knowledge Graph filtering, BFS neighborhood (Local Graph), deterministic layout,
// and mdBook-compatible SUMMARY.md builder. Zero DB/DOM deps for instant unit testing.

export type GraphNode = {
  id: string;
  title: string;
  kind: "board" | "doc";
  spaceId: string;
  status: string | null;
  tags: string[];
  url: string;
  degree?: number;
  orphan?: boolean;
};

export type GraphEdge = {
  from: string;
  to: string;
  kind: string;
};

export function filterGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  opts: {
    spaceId?: string;
    tag?: string;
    orphansOnly?: boolean;
    focusId?: string;
    depth?: number;
  } = {},
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const degree = new Map<string, number>();
  for (const n of nodes) degree.set(n.id, 0);
  const nodeSet = new Set(nodes.map((n) => n.id));
  const validEdges = edges.filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to));
  for (const e of validEdges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }

  let kept = nodes.map((n) => {
    const d = degree.get(n.id) ?? 0;
    return { ...n, degree: d, orphan: d === 0 };
  });

  if (opts.focusId && nodeSet.has(opts.focusId)) {
    const maxDepth = Math.min(Math.max(opts.depth ?? 1, 1), 3);
    const adj = new Map<string, Set<string>>();
    for (const e of validEdges) {
      if (!adj.has(e.from)) adj.set(e.from, new Set());
      if (!adj.has(e.to)) adj.set(e.to, new Set());
      adj.get(e.from)?.add(e.to);
      adj.get(e.to)?.add(e.from);
    }
    const visited = new Set<string>([opts.focusId]);
    let frontier = [opts.focusId];
    for (let d = 0; d < maxDepth; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const nbr of adj.get(id) ?? []) {
          if (!visited.has(nbr)) {
            visited.add(nbr);
            next.push(nbr);
          }
        }
      }
      frontier = next;
    }
    kept = kept.filter((n) => visited.has(n.id));
  }

  if (opts.spaceId) kept = kept.filter((n) => n.spaceId === opts.spaceId);
  if (opts.tag) {
    const needle = opts.tag.toLowerCase().replace(/^#/, "");
    kept = kept.filter((n) =>
      n.tags.some((t) => t.toLowerCase() === needle || t.toLowerCase().startsWith(`${needle}/`)),
    );
  }
  if (opts.orphansOnly) kept = kept.filter((n) => n.orphan);

  const keptIds = new Set(kept.map((n) => n.id));
  const outEdges = validEdges.filter((e) => keptIds.has(e.from) && keptIds.has(e.to));
  return { nodes: kept, edges: outEdges };
}

/** Deterministic lightweight force layout (returns x,y coordinates inside width x height). */
export function layoutGraph(
  nodes: { id: string }[],
  edges: GraphEdge[],
  width = 900,
  height = 560,
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  const total = nodes.length;
  if (!total) return pos;

  const indexById = new Map<string, number>();
  const deg = new Int32Array(total);
  for (let i = 0; i < total; i++) indexById.set((nodes[i] as { id: string }).id, i);
  for (const e of edges) {
    const u = indexById.get(e.from);
    const v = indexById.get(e.to);
    if (u === undefined || v === undefined) continue;
    deg[u] = (deg[u] as number) + 1;
    deg[v] = (deg[v] as number) + 1;
  }

  // Separate connected nodes (force layout in upper/center canvas) from orphans (tidy grid below).
  const connected: { id: string }[] = [];
  const orphans: { id: string }[] = [];
  for (let i = 0; i < total; i++) {
    const node = nodes[i] as { id: string };
    if ((deg[i] as number) > 0) connected.push(node);
    else orphans.push(node);
  }

  const padX = 72;
  const padY = 56;
  const hasOrphans = orphans.length > 0;
  const orphanRows = hasOrphans
    ? Math.ceil(orphans.length / Math.max(4, Math.floor((width - 2 * padX) / 132)))
    : 0;
  const orphanBandH = hasOrphans ? Math.min(height * 0.55, orphanRows * 46 + 24) : 0;
  const mainH = Math.max(180, height - orphanBandH);

  // 1. Place connected nodes with zero-allocation flat typed arrays.
  const n = connected.length;
  if (n === 1) {
    pos.set((connected[0] as { id: string }).id, { x: width / 2, y: mainH / 2 });
  } else if (n > 1) {
    const cx = width / 2;
    const cy = mainH / 2;
    const radius = Math.min(width - 2 * padX, mainH - 2 * padY) * 0.36;
    const connIdx = new Map<string, number>();
    const px = new Float64Array(n);
    const py = new Float64Array(n);
    const dx = new Float64Array(n);
    const dy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const id = (connected[i] as { id: string }).id;
      connIdx.set(id, i);
      const angle = (2 * Math.PI * i) / n;
      px[i] = cx + Math.cos(angle) * radius;
      py[i] = cy + Math.sin(angle) * radius;
    }

    const edgeU: number[] = [];
    const edgeV: number[] = [];
    for (const e of edges) {
      const u = connIdx.get(e.from);
      const v = connIdx.get(e.to);
      if (u === undefined || v === undefined) continue;
      edgeU.push(u);
      edgeV.push(v);
    }
    const edgeCount = edgeU.length;
    const iterations = Math.min(60, Math.max(24, Math.floor(1800 / n)));
    const k = Math.min(130, Math.sqrt((width * mainH) / n) * 0.65);
    const k2 = k * k;
    const invK = 1 / k;
    const maxX = width - padX;
    const maxY = mainH - padY;

    for (let step = 0; step < iterations; step++) {
      dx.fill(0);
      dy.fill(0);
      for (let i = 0; i < n; i++) {
        const pxi = px[i] as number;
        const pyi = py[i] as number;
        let dxi = dx[i] as number;
        let dyi = dy[i] as number;
        for (let j = i + 1; j < n; j++) {
          const vx = pxi - (px[j] as number) || 0.01;
          const vy = pyi - (py[j] as number) || 0.01;
          const dist = Math.max(48, Math.hypot(vx, vy));
          const factor = k2 / (dist * dist);
          const fx = vx * factor;
          const fy = vy * factor;
          dxi += fx;
          dyi += fy;
          dx[j] = (dx[j] as number) - fx;
          dy[j] = (dy[j] as number) - fy;
        }
        dx[i] = dxi;
        dy[i] = dyi;
      }
      for (let e = 0; e < edgeCount; e++) {
        const u = edgeU[e] as number;
        const v = edgeV[e] as number;
        const vx = (px[u] as number) - (px[v] as number);
        const vy = (py[u] as number) - (py[v] as number);
        const dist = Math.hypot(vx, vy) || 0.01;
        const factor = dist * invK;
        const fx = vx * factor;
        const fy = vy * factor;
        dx[u] = (dx[u] as number) - fx;
        dy[u] = (dy[u] as number) - fy;
        dx[v] = (dx[v] as number) + fx;
        dy[v] = (dy[v] as number) + fy;
      }
      const temp = 12 * (1 - step / iterations) + 2;
      for (let i = 0; i < n; i++) {
        const x = px[i] as number;
        const y = py[i] as number;
        const dxi = (dx[i] as number) + (cx - x) * 0.08;
        const dyi = (dy[i] as number) + (cy - y) * 0.08;
        const len = Math.hypot(dxi, dyi) || 0.01;
        const scale = len < temp ? 1 : temp / len;
        px[i] = Math.min(maxX, Math.max(padX, x + dxi * scale));
        py[i] = Math.min(maxY, Math.max(padY, y + dyi * scale));
      }
    }
    for (let i = 0; i < n; i++) {
      pos.set((connected[i] as { id: string }).id, { x: px[i] as number, y: py[i] as number });
    }
  }

  // 2. Arrange orphan nodes in an evenly-spaced grid band so labels never overlap or jam borders.
  if (hasOrphans) {
    const cols = Math.max(4, Math.min(orphans.length, Math.floor((width - 2 * padX) / 132)));
    const rows = Math.ceil(orphans.length / cols);
    const cellW = (width - 2 * padX) / Math.max(1, cols);
    const startY = connected.length === 0 ? Math.max(padY, (height - rows * 60) / 2) : mainH + 12;
    const availH = Math.max(rows * 32, height - startY - 48);
    const cellH = Math.min(64, availH / Math.max(1, rows));
    orphans.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      pos.set(node.id, {
        x: Math.min(width - 48, Math.max(48, padX + cellW * (col + 0.5))),
        y: Math.min(height - 48, Math.max(48, startY + cellH * (row + 0.5))),
      });
    });
  }
  return pos;
}

/** Build mdBook-compatible SUMMARY.md for a Book Mode folder. */
export function buildSummaryMd(
  bookTitle: string,
  chapters: { id: string; title: string; kind: "board" | "doc" }[],
): string {
  const lines = [`# ${bookTitle}`, ""];
  chapters.forEach((ch, idx) => {
    const slug = `${String(idx + 1).padStart(2, "0")}-${ch.id}`;
    const ext = ch.kind === "doc" ? "md" : "board.md";
    lines.push(`- [${ch.title}](${slug}.${ext})`);
  });
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// Interactive force simulation (Obsidian-style "Forces" panel + node dragging).
// ---------------------------------------------------------------------------

/** User-tunable forces. Every field is clamped by `normalizeForces`. */
export type ForceSettings = {
  /** Node-to-node repulsion multiplier (0–5). */
  repel: number;
  /** Preferred edge length in px (30–300). */
  linkDistance: number;
  /** How strongly edges pull toward `linkDistance` (0–1). */
  linkForce: number;
  /** Pull toward the canvas centre (0–1). */
  center: number;
  /** Node radius multiplier (0.5–3). */
  nodeSize: number;
};

export const DEFAULT_FORCES: ForceSettings = {
  repel: 1,
  linkDistance: 90,
  linkForce: 0.5,
  center: 0.3,
  nodeSize: 1,
};

export const FORCE_LIMITS: Record<keyof ForceSettings, { min: number; max: number; step: number }> =
  {
    repel: { min: 0, max: 5, step: 0.1 },
    linkDistance: { min: 30, max: 300, step: 5 },
    linkForce: { min: 0, max: 1, step: 0.05 },
    center: { min: 0, max: 1, step: 0.05 },
    nodeSize: { min: 0.5, max: 3, step: 0.1 },
  };

/** Coerce untrusted input (e.g. localStorage JSON) into valid force settings. */
export function normalizeForces(raw: unknown): ForceSettings {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_FORCES };
  for (const key of Object.keys(FORCE_LIMITS) as (keyof ForceSettings)[]) {
    const v = src[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const { min, max } = FORCE_LIMITS[key];
    out[key] = Math.min(max, Math.max(min, v));
  }
  return out;
}

export type ForceSim = {
  ids: string[];
  index: Map<string, number>;
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  /** 1 = pinned (being dragged): forces never move it. */
  fixed: Uint8Array;
  /** Visual radius per node, used by the collision force so circles never overlap. */
  radius: Float64Array;
  edgeU: Int32Array;
  edgeV: Int32Array;
  /** Simulation "heat": forces scale with it; the sim is idle once it drops below ALPHA_MIN. */
  alpha: number;
  /** Heat the sim relaxes toward (raised while dragging so neighbours keep reacting). */
  alphaTarget: number;
};

export const ALPHA_MIN = 0.002;
const ALPHA_DECAY = 0.035;
const VELOCITY_DECAY = 0.55;
/** Many-body strength: force ∝ REPEL_BASE·repel/d (d3-force's 1/d law). */
const REPEL_BASE = 40;
const COLLIDE_GAP = 4;
const COLLIDE_STRENGTH = 0.35;

/** Build a simulation seeded from existing coordinates (unknown nodes start at the centre). */
export function createForceSim(
  nodes: { id: string }[],
  edges: GraphEdge[],
  initial: Map<string, { x: number; y: number }>,
  center: { x: number; y: number },
): ForceSim {
  const n = nodes.length;
  const ids = nodes.map((node) => node.id);
  const index = new Map<string, number>();
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const id = ids[i] as string;
    index.set(id, i);
    const p = initial.get(id);
    // Deterministic small jitter keeps coincident nodes from sticking together.
    x[i] = p ? p.x : center.x + Math.cos(i) * (10 + i);
    y[i] = p ? p.y : center.y + Math.sin(i) * (10 + i);
  }
  const seen = new Set<string>();
  const us: number[] = [];
  const vs: number[] = [];
  for (const e of edges) {
    const u = index.get(e.from);
    const v = index.get(e.to);
    if (u === undefined || v === undefined || u === v) continue;
    const key = u < v ? `${u}:${v}` : `${v}:${u}`;
    if (seen.has(key)) continue;
    seen.add(key);
    us.push(u);
    vs.push(v);
  }
  return {
    ids,
    index,
    x,
    y,
    vx: new Float64Array(n),
    vy: new Float64Array(n),
    fixed: new Uint8Array(n),
    radius: new Float64Array(n).fill(8),
    edgeU: Int32Array.from(us),
    edgeV: Int32Array.from(vs),
    alpha: 1,
    alphaTarget: 0,
  };
}

/**
 * Advance the simulation one tick (velocity Verlet, d3-force style).
 * Returns false once the simulation has cooled and stopped moving.
 */
export function stepForceSim(
  sim: ForceSim,
  forces: ForceSettings,
  center: { x: number; y: number },
): boolean {
  const n = sim.ids.length;
  if (!n) return false;
  sim.alpha += (sim.alphaTarget - sim.alpha) * ALPHA_DECAY;
  if (sim.alpha < ALPHA_MIN && sim.alphaTarget === 0) {
    sim.alpha = 0;
    return false;
  }
  const { x, y, vx, vy, fixed, radius, edgeU, edgeV } = sim;
  const alpha = sim.alpha;

  // Repulsion: inverse-square, softened so overlapping nodes do not explode.
  // Collision keeps a small gap between circles (strength independent of alpha).
  const repel = forces.repel * REPEL_BASE * alpha;
  for (let i = 0; i < n; i++) {
    const xi = x[i] as number;
    const yi = y[i] as number;
    const ri = (radius[i] as number) + COLLIDE_GAP;
    for (let j = i + 1; j < n; j++) {
      let dx = xi - (x[j] as number);
      let dy = yi - (y[j] as number);
      let d2 = dx * dx + dy * dy;
      if (d2 < 1e-6) {
        dx = ((i * 7 + j * 13) % 11) / 11 - 0.5;
        dy = ((i * 11 + j * 7) % 13) / 13 - 0.5;
        d2 = dx * dx + dy * dy;
      }
      let f = repel / Math.max(d2, 36);
      const minD = ri + (radius[j] as number);
      if (d2 < minD * minD) {
        const d = Math.sqrt(d2);
        f += ((minD - d) / d) * COLLIDE_STRENGTH;
      }
      if (f === 0) continue;
      const fx = dx * f;
      const fy = dy * f;
      vx[i] = (vx[i] as number) + fx;
      vy[i] = (vy[i] as number) + fy;
      vx[j] = (vx[j] as number) - fx;
      vy[j] = (vy[j] as number) - fy;
    }
  }

  // Springs toward the preferred link distance.
  const k = forces.linkForce * alpha;
  if (k > 0) {
    for (let e = 0; e < edgeU.length; e++) {
      const u = edgeU[e] as number;
      const v = edgeV[e] as number;
      const dx = (x[v] as number) + (vx[v] as number) - (x[u] as number) - (vx[u] as number);
      const dy = (y[v] as number) + (vy[v] as number) - (y[u] as number) - (vy[u] as number);
      const d = Math.hypot(dx, dy) || 1e-3;
      const s = ((d - forces.linkDistance) / d) * k * 0.5;
      vx[u] = (vx[u] as number) + dx * s;
      vy[u] = (vy[u] as number) + dy * s;
      vx[v] = (vx[v] as number) - dx * s;
      vy[v] = (vy[v] as number) - dy * s;
    }
  }

  // Gravity toward the centre, then integrate.
  const g = forces.center * 0.1 * alpha;
  let moving = false;
  for (let i = 0; i < n; i++) {
    if (fixed[i]) {
      vx[i] = 0;
      vy[i] = 0;
      continue;
    }
    let nvx = ((vx[i] as number) + (center.x - (x[i] as number)) * g) * VELOCITY_DECAY;
    let nvy = ((vy[i] as number) + (center.y - (y[i] as number)) * g) * VELOCITY_DECAY;
    const speed = Math.hypot(nvx, nvy);
    if (speed > 40) {
      nvx = (nvx / speed) * 40;
      nvy = (nvy / speed) * 40;
    }
    vx[i] = nvx;
    vy[i] = nvy;
    x[i] = (x[i] as number) + nvx;
    y[i] = (y[i] as number) + nvy;
    if (speed > 0.02) moving = true;
  }
  return moving || sim.alphaTarget > 0 || sim.alpha >= ALPHA_MIN;
}

/** Run ticks synchronously (pre-settle before first paint). Work is capped for big graphs. */
export function settleForceSim(
  sim: ForceSim,
  forces: ForceSettings,
  center: { x: number; y: number },
  maxTicks = 300,
): void {
  const n = Math.max(1, sim.ids.length);
  const budget = Math.max(20, Math.floor(30_000_000 / (n * n)));
  const ticks = Math.min(maxTicks, budget);
  for (let t = 0; t < ticks; t++) if (!stepForceSim(sim, forces, center)) break;
}

/** Re-heat the simulation (after a drag or a force change). */
export function reheatForceSim(sim: ForceSim, alpha = 0.5): void {
  sim.alpha = Math.max(sim.alpha, alpha);
}

/** Current node coordinates as a map (for rendering). */
export function simPositions(sim: ForceSim): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < sim.ids.length; i++) {
    out.set(sim.ids[i] as string, { x: sim.x[i] as number, y: sim.y[i] as number });
  }
  return out;
}

/** viewBox (x, y, zoom) that frames every position with padding; zoom = canvas / viewBox. */
export function fitViewBox(
  positions: Iterable<{ x: number; y: number }>,
  width: number,
  height: number,
  pad = 60,
  zoomRange: [number, number] = [0.2, 1.5],
): { x: number; y: number; zoom: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of positions) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, zoom: 1 };
  const bw = maxX - minX + 2 * pad;
  const bh = maxY - minY + 2 * pad;
  const zoom = Math.min(zoomRange[1], Math.max(zoomRange[0], Math.min(width / bw, height / bh)));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { x: cx - width / zoom / 2, y: cy - height / zoom / 2, zoom };
}

/** Set per-node radii (collision force) from a lookup by node id. */
export function setSimRadii(sim: ForceSim, radiusOf: (id: string) => number): void {
  for (let i = 0; i < sim.ids.length; i++) sim.radius[i] = radiusOf(sim.ids[i] as string);
}

// ---------------------------------------------------------------------------
// Obsidian-style graph settings: Filters (tags as nodes), Groups, Display.
// ---------------------------------------------------------------------------

/** A node as drawn in /graph: notes plus optional synthetic `#tag` nodes. */
export type ViewNode = Omit<GraphNode, "kind"> & { kind: GraphNode["kind"] | "tag" };

export const TAG_NODE_PREFIX = "tag:";

/** Add one node per tag and an edge from every note to each of its tags (Obsidian "Tags"). */
export function withTagNodes(
  nodes: GraphNode[],
  edges: GraphEdge[],
): { nodes: ViewNode[]; edges: GraphEdge[] } {
  const tagDegree = new Map<string, number>();
  const tagEdges: GraphEdge[] = [];
  for (const n of nodes) {
    for (const t of new Set(n.tags)) {
      tagDegree.set(t, (tagDegree.get(t) ?? 0) + 1);
      tagEdges.push({ from: n.id, to: `${TAG_NODE_PREFIX}${t}`, kind: "tag" });
    }
  }
  const tagNodes: ViewNode[] = [...tagDegree.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([t, degree]) => ({
      id: `${TAG_NODE_PREFIX}${t}`,
      title: `#${t}`,
      kind: "tag",
      spaceId: "",
      status: null,
      tags: [t],
      url: "",
      degree,
      orphan: false,
    }));
  const tagged = new Set(tagEdges.map((e) => e.from));
  return {
    // A note that gains a tag edge is no longer an orphan in this view.
    nodes: [
      ...nodes.map((n) => (n.orphan && tagged.has(n.id) ? { ...n, orphan: false } : n)),
      ...tagNodes,
    ],
    edges: [...edges, ...tagEdges],
  };
}

export type ColorGroup = { query: string; color: string };

/**
 * Obsidian-like group query: `#tag` or `tag:x` (nested-tag aware), `kind:doc|board`,
 * `status:x`, otherwise a case-insensitive title substring.
 */
export function matchesGroupQuery(
  node: Pick<ViewNode, "title" | "tags" | "kind" | "status">,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const tagQ = q.startsWith("#")
    ? q.slice(1)
    : q.startsWith("tag:")
      ? q.slice(4).replace(/^#/, "")
      : null;
  if (tagQ !== null) {
    if (!tagQ) return false;
    return node.tags.some((t) => {
      const tl = t.toLowerCase();
      return tl === tagQ || tl.startsWith(`${tagQ}/`);
    });
  }
  if (q.startsWith("kind:")) return node.kind === q.slice(5).trim();
  if (q.startsWith("status:")) return (node.status ?? "").toLowerCase() === q.slice(7).trim();
  return node.title.toLowerCase().includes(q);
}

/** Colour of the first matching group (groups are ordered like Obsidian's list). */
export function groupColorFor(
  node: Pick<ViewNode, "title" | "tags" | "kind" | "status">,
  groups: ColorGroup[],
): string | null {
  for (const g of groups) if (matchesGroupQuery(node, g.query)) return g.color;
  return null;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function normalizeGroups(raw: unknown): ColorGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: ColorGroup[] = [];
  for (const g of raw.slice(0, 20)) {
    if (!g || typeof g !== "object") continue;
    const { query, color } = g as Record<string, unknown>;
    if (typeof query !== "string" || typeof color !== "string" || !HEX_COLOR.test(color)) continue;
    out.push({ query: query.slice(0, 120), color: color.toLowerCase() });
  }
  return out;
}

export type DisplaySettings = {
  /** Draw arrowheads on links (direction = from → to). */
  arrows: boolean;
  /** Labels fade out when zoom drops below this (0 = always shown, 2 = only close up). */
  textFade: number;
  /** Link stroke multiplier. */
  linkThickness: number;
  /** Show tags as their own nodes. */
  showTags: boolean;
};

export const DEFAULT_DISPLAY: DisplaySettings = {
  arrows: false,
  textFade: 0.5,
  linkThickness: 1,
  showTags: false,
};

export const DISPLAY_LIMITS = {
  textFade: { min: 0, max: 2, step: 0.05 },
  linkThickness: { min: 0.3, max: 4, step: 0.1 },
} as const;

export function normalizeDisplay(raw: unknown): DisplaySettings {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown, k: keyof typeof DISPLAY_LIMITS) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.min(DISPLAY_LIMITS[k].max, Math.max(DISPLAY_LIMITS[k].min, v))
      : DEFAULT_DISPLAY[k];
  return {
    arrows: typeof src.arrows === "boolean" ? src.arrows : DEFAULT_DISPLAY.arrows,
    textFade: num(src.textFade, "textFade"),
    linkThickness: num(src.linkThickness, "linkThickness"),
    showTags: typeof src.showTags === "boolean" ? src.showTags : DEFAULT_DISPLAY.showTags,
  };
}

/** Label opacity for the current zoom: fades over a 0.3 zoom band below the threshold. */
export function labelOpacity(zoom: number, textFade: number): number {
  if (textFade <= 0) return 1;
  return Math.min(1, Math.max(0, (zoom - textFade) / 0.3 + 1));
}
