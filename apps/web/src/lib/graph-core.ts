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
  const n = nodes.length;
  if (!n) return pos;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.36;
  nodes.forEach((node, i) => {
    const angle = (2 * Math.PI * i) / n;
    pos.set(node.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  });
  if (n <= 1) return pos;

  const iterations = Math.min(60, Math.max(20, Math.floor(1800 / n)));
  const k = Math.sqrt((width * height) / n) * 0.55;
  const k2 = k * k;
  const invK = 1 / k;

  // Flat typed arrays eliminate per-iteration object/Map allocations and string hash lookups.
  const indexById = new Map<string, number>();
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const id = (nodes[i] as { id: string }).id;
    indexById.set(id, i);
    const angle = (2 * Math.PI * i) / n;
    px[i] = cx + Math.cos(angle) * radius;
    py[i] = cy + Math.sin(angle) * radius;
  }

  const edgeU: number[] = [];
  const edgeV: number[] = [];
  for (const e of edges) {
    const u = indexById.get(e.from);
    const v = indexById.get(e.to);
    if (u === undefined || v === undefined) continue;
    edgeU.push(u);
    edgeV.push(v);
  }
  const edgeCount = edgeU.length;
  const maxX = width - 48;
  const maxY = height - 48;

  for (let step = 0; step < iterations; step++) {
    dx.fill(0);
    dy.fill(0);
    // repulsion
    for (let i = 0; i < n; i++) {
      const pxi = px[i] as number;
      const pyi = py[i] as number;
      let dxi = dx[i] as number;
      let dyi = dy[i] as number;
      for (let j = i + 1; j < n; j++) {
        const vx = pxi - (px[j] as number) || 0.01;
        const vy = pyi - (py[j] as number) || 0.01;
        const dist2 = vx * vx + vy * vy || 0.0001;
        const factor = k2 / dist2;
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
    // attraction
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
    // gentle gravity + step clamp
    const temp = 12 * (1 - step / iterations) + 2;
    for (let i = 0; i < n; i++) {
      const x = px[i] as number;
      const y = py[i] as number;
      const dxi = (dx[i] as number) + (cx - x) * 0.05;
      const dyi = (dy[i] as number) + (cy - y) * 0.05;
      const len = Math.hypot(dxi, dyi) || 0.01;
      const scale = len < temp ? 1 : temp / len;
      const nx = x + dxi * scale;
      const ny = y + dyi * scale;
      px[i] = Math.min(maxX, Math.max(48, nx));
      py[i] = Math.min(maxY, Math.max(48, ny));
    }
  }
  for (let i = 0; i < n; i++) {
    pos.set((nodes[i] as { id: string }).id, { x: px[i] as number, y: py[i] as number });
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
