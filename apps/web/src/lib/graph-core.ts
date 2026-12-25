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
