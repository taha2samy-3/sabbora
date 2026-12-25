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
  for (let step = 0; step < iterations; step++) {
    const disp = new Map<string, { dx: number; dy: number }>();
    for (const node of nodes) disp.set(node.id, { dx: 0, dy: 0 });
    // repulsion
    for (let i = 0; i < n; i++) {
      const a = nodes[i] as { id: string };
      const pa = pos.get(a.id) as { x: number; y: number };
      const da = disp.get(a.id) as { dx: number; dy: number };
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j] as { id: string };
        const pb = pos.get(b.id) as { x: number; y: number };
        const db = disp.get(b.id) as { dx: number; dy: number };
        const vx = pa.x - pb.x || 0.01;
        const vy = pa.y - pb.y || 0.01;
        const dist = Math.hypot(vx, vy) || 0.01;
        const f = (k * k) / dist;
        const fx = (vx / dist) * f;
        const fy = (vy / dist) * f;
        da.dx += fx;
        da.dy += fy;
        db.dx -= fx;
        db.dy -= fy;
      }
    }
    // attraction
    for (const e of edges) {
      const pa = pos.get(e.from);
      const pb = pos.get(e.to);
      const da = disp.get(e.from);
      const db = disp.get(e.to);
      if (!pa || !pb || !da || !db) continue;
      const vx = pa.x - pb.x;
      const vy = pa.y - pb.y;
      const dist = Math.hypot(vx, vy) || 0.01;
      const f = (dist * dist) / k;
      const fx = (vx / dist) * f;
      const fy = (vy / dist) * f;
      da.dx -= fx;
      da.dy -= fy;
      db.dx += fx;
      db.dy += fy;
    }
    // gentle gravity + step clamp
    const temp = 12 * (1 - step / iterations) + 2;
    for (const node of nodes) {
      const p = pos.get(node.id) as { x: number; y: number };
      const d = disp.get(node.id) as { dx: number; dy: number };
      d.dx += (cx - p.x) * 0.05;
      d.dy += (cy - p.y) * 0.05;
      const len = Math.hypot(d.dx, d.dy) || 0.01;
      const cap = Math.min(len, temp);
      p.x = Math.min(width - 48, Math.max(48, p.x + (d.dx / len) * cap));
      p.y = Math.min(height - 48, Math.max(48, p.y + (d.dy / len) * cap));
    }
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
