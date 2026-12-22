// CAD-grade geometry, inspection, routing, alignment, dimension lines, and Markdown board I/O
// for the MCP server. Pure functions: fast, deterministic, and unit tested.
import { type El, linear, shape, text } from "./elements.ts";
import { type Box, boxOf } from "./layout.ts";
import { analyzeMarkdownLayout, analyzeTextFit, type FontKind } from "./text-metrics.ts";

export type DetailLevel = "summary" | "standard" | "cad";

export const snap = (n: number, grid = 0) => (grid > 0 ? Math.round(n / grid) * grid : n);
const round1 = (n: number) => Math.round(n * 10) / 10;

const fontKindOf = (e: El): FontKind => {
  const f = e.fontFamily;
  if (f === 8) return "code";
  if (f === 6 || f === 7) return "normal";
  return "hand";
};

export type ElementMeta = { layer?: string; owner?: "ai" | "user" };
export function metaOf(e: El): ElementMeta {
  const cd = e.customData as { sabbora?: ElementMeta } | undefined;
  return cd?.sabbora ?? {};
}

export function withMeta(e: El, meta: ElementMeta): El {
  const cd = (e.customData as Record<string, unknown> | undefined) ?? {};
  const prev = (cd.sabbora as ElementMeta | undefined) ?? {};
  const next = { ...prev, ...meta };
  return { ...e, customData: { ...cd, sabbora: next } };
}

/** Absolute scene points and segment lengths/angles for an arrow/line/freedraw element. */
export function geometryOfLinear(e: El) {
  const x = (e.x as number) ?? 0;
  const y = (e.y as number) ?? 0;
  const pts = (Array.isArray(e.points) ? e.points : []) as [number, number][];
  const scenePts = pts.map(([px, py]) => [round1(x + px), round1(y + py)] as [number, number]);
  const segments = [];
  for (let i = 1; i < scenePts.length; i++) {
    const [x1, y1] = scenePts[i - 1] as [number, number];
    const [x2, y2] = scenePts[i] as [number, number];
    const dx = round1(x2 - x1);
    const dy = round1(y2 - y1);
    segments.push({
      from: [x1, y1],
      to: [x2, y2],
      dx,
      dy,
      length: round1(Math.hypot(dx, dy)),
      angle_deg: round1((Math.atan2(dy, dx) * 180) / Math.PI),
    });
  }
  return { points_scene: scenePts, segments };
}

/** Edges and center of a box (for exact CAD-style referencing). */
export function anchorsOf(b: Box) {
  const cx = round1(b.x + b.width / 2);
  const cy = round1(b.y + b.height / 2);
  return {
    center: { x: cx, y: cy },
    top: { x: cx, y: round1(b.y) },
    right: { x: round1(b.x + b.width), y: cy },
    bottom: { x: cx, y: round1(b.y + b.height) },
    left: { x: round1(b.x), y: cy },
  };
}

/** Rich element description at the requested detail level (`summary` | `standard` | `cad`). */
export function describeElement(
  e: El,
  labels: Map<string, string>,
  detail: DetailLevel = "standard",
  zIndex = 0,
): Record<string, unknown> {
  const cd = e.customData as
    | {
        kind?: string;
        source?: string;
        pending?: boolean;
        options?: { fontSize?: number; look?: "hand-drawn" | "clean"; width?: number };
        sabbora?: ElementMeta;
      }
    | undefined;
  const b = boxOf(e as Record<string, unknown>);
  const type = cd?.kind === "rich-block" ? "markdown" : e.type;
  const out: Record<string, unknown> = {
    id: e.id,
    type,
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
  };
  if (e.type === "text") out.text = e.text;
  if (labels.has(e.id)) out.label = labels.get(e.id);
  if (cd?.kind === "rich-block" && detail !== "summary") {
    out.markdown = cd.source;
    if (cd.pending) out.rendering = "waits for the board to be opened in a browser";
  }
  if (e.type === "arrow" || e.type === "line") {
    out.from = (e.startBinding as { elementId?: string } | null)?.elementId;
    out.to = (e.endBinding as { elementId?: string } | null)?.elementId;
  }
  if (cd?.sabbora?.layer) out.layer = cd.sabbora.layer;
  if (cd?.sabbora?.owner) out.owner = cd.sabbora.owner;
  if (e.frameId) out.frame_id = e.frameId;
  if (detail === "summary") return out;

  if (e.strokeColor && e.strokeColor !== "#1e1e1e") out.stroke_color = e.strokeColor;
  if (e.backgroundColor && e.backgroundColor !== "transparent")
    out.background_color = e.backgroundColor;
  if (e.link) out.link = e.link;

  // Compact text-fit signal so the AI immediately notices cramped/overflowing content
  if (e.type === "text" && typeof e.text === "string") {
    const fit = analyzeTextFit(e.text, b.width, b.height, {
      fontSize: (e.fontSize as number) ?? 20,
      font: fontKindOf(e),
    });
    if (detail === "cad" || fit.overflow || fit.cramped) out.text_fit = fit;
  } else if (labels.has(e.id)) {
    const fit = analyzeTextFit(labels.get(e.id) as string, b.width, b.height, {
      fontSize: 20,
      font: "hand",
      isLabel: true,
    });
    if (detail === "cad" || fit.overflow || fit.cramped) out.text_fit = fit;
  } else if (cd?.kind === "rich-block" && typeof cd.source === "string") {
    const md = analyzeMarkdownLayout(
      cd.source,
      b.width || cd.options?.width || 560,
      cd.options?.fontSize ?? 20,
      cd.options?.look ?? "hand-drawn",
    );
    if (detail === "cad" || md.cramped) out.text_fit = md;
  }

  if (detail === "cad") {
    out.z_index = zIndex;
    out.locked = Boolean(e.locked);
    out.edges = anchorsOf(b);
    out.angle_deg = round1((((e.angle as number) ?? 0) * 180) / Math.PI);
    out.style = {
      stroke_color: e.strokeColor ?? "#1e1e1e",
      background_color: e.backgroundColor ?? "transparent",
      fill_style: e.fillStyle ?? "solid",
      stroke_width: e.strokeWidth ?? 2,
      stroke_style: e.strokeStyle ?? "solid",
      roughness: e.roughness ?? 1,
      opacity: e.opacity ?? 100,
      roundness: e.roundness ?? null,
    };
    if (Array.isArray(e.groupIds) && e.groupIds.length) out.group_ids = e.groupIds;
    if (Array.isArray(e.boundElements) && e.boundElements.length)
      out.bound_elements = e.boundElements;
    if (e.type === "arrow" || e.type === "line" || e.type === "freedraw") {
      Object.assign(out, geometryOfLinear(e));
      if (e.type === "arrow") {
        out.start_arrowhead = e.startArrowhead ?? null;
        out.end_arrowhead = e.endArrowhead ?? "arrow";
        out.elbowed = Boolean(e.elbowed);
      }
    }
  }
  return out;
}

const overlapRect = (a: Box, b: Box) => {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return {
    x: Math.round(x1),
    y: Math.round(y1),
    width: Math.round(x2 - x1),
    height: Math.round(y2 - y1),
    area: Math.round((x2 - x1) * (y2 - y1)),
  };
};

const segmentIntersectsRect = (
  p1: [number, number],
  p2: [number, number],
  r: Box,
  pad = 2,
): boolean => {
  const minX = r.x - pad;
  const maxX = r.x + r.width + pad;
  const minY = r.y - pad;
  const maxY = r.y + r.height + pad;
  // sample along the segment (fast, exact enough for board checks)
  const steps = Math.max(6, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 12));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = p1[0] + (p2[0] - p1[0]) * t;
    const y = p1[1] + (p2[1] - p1[1]) * t;
    if (x > minX && x < maxX && y > minY && y < maxY) return true;
  }
  return false;
};

/** Full geometric inspection report for the AI: overlaps, cramped text, crossing arrows, pending blocks. */
export function inspectLayout(live: El[]) {
  const labels = new Map<string, string>();
  for (const e of live) {
    if (e.type === "text" && e.containerId) labels.set(e.containerId as string, e.text as string);
  }
  const shapes = live.filter(
    (e) =>
      !(e.type === "text" && e.containerId) &&
      e.type !== "arrow" &&
      e.type !== "line" &&
      e.type !== "frame",
  );
  const arrows = live.filter((e) => e.type === "arrow" || e.type === "line");

  const overlaps: { a: string; b: string; rect: Box & { area: number } }[] = [];
  for (let i = 0; i < shapes.length; i++) {
    const ea = shapes[i] as El;
    const ba = boxOf(ea as Record<string, unknown>);
    for (let j = i + 1; j < shapes.length; j++) {
      const eb = shapes[j] as El;
      // allow labels inside a shape or items deliberately grouped inside same frame overlap only if they truly hit
      if (ea.frameId && ea.frameId !== eb.frameId) continue;
      const bb = boxOf(eb as Record<string, unknown>);
      const ov = overlapRect(ba, bb);
      if (ov && ov.area > 16) overlaps.push({ a: ea.id, b: eb.id, rect: ov });
    }
  }

  const textIssues: Record<string, unknown>[] = [];
  const pendingBlocks: { id: string; estimated_box: Box }[] = [];
  for (const e of shapes) {
    const b = boxOf(e as Record<string, unknown>);
    const cd = e.customData as
      | {
          kind?: string;
          source?: string;
          pending?: boolean;
          options?: { fontSize?: number; look?: "hand-drawn" | "clean" };
        }
      | undefined;
    if (e.type === "text" && typeof e.text === "string") {
      const fit = analyzeTextFit(e.text, b.width, b.height, {
        fontSize: (e.fontSize as number) ?? 20,
        font: fontKindOf(e),
      });
      if (fit.overflow || fit.cramped) {
        textIssues.push({ id: e.id, kind: "text", ...fit });
      }
    } else if (labels.has(e.id)) {
      const fit = analyzeTextFit(labels.get(e.id) as string, b.width, b.height, {
        fontSize: 20,
        font: "hand",
        isLabel: true,
      });
      if (fit.overflow || fit.cramped) {
        textIssues.push({ id: e.id, kind: "shape_label", ...fit });
      }
    } else if (cd?.kind === "rich-block" && typeof cd.source === "string") {
      if (cd.pending) pendingBlocks.push({ id: e.id, estimated_box: b });
      const md = analyzeMarkdownLayout(
        cd.source,
        b.width,
        cd.options?.fontSize ?? 20,
        cd.options?.look ?? "hand-drawn",
      );
      if (md.cramped) textIssues.push({ id: e.id, kind: "markdown", ...md });
    }
  }

  const arrowIssues: { id: string; crosses: string }[] = [];
  for (const a of arrows) {
    const fromId = (a.startBinding as { elementId?: string } | null)?.elementId;
    const toId = (a.endBinding as { elementId?: string } | null)?.elementId;
    const { points_scene } = geometryOfLinear(a);
    for (let i = 1; i < points_scene.length; i++) {
      const p1 = points_scene[i - 1] as [number, number];
      const p2 = points_scene[i] as [number, number];
      for (const s of shapes) {
        if (s.id === fromId || s.id === toId) continue;
        if (segmentIntersectsRect(p1, p2, boxOf(s as Record<string, unknown>))) {
          arrowIssues.push({ id: a.id, crosses: s.id });
          break;
        }
      }
    }
  }

  return {
    ok: overlaps.length === 0 && textIssues.length === 0 && arrowIssues.length === 0,
    overlaps,
    text_issues: textIssues,
    arrow_issues: arrowIssues,
    pending_blocks: pendingBlocks,
    counts: {
      elements: shapes.length + arrows.length,
      overlaps: overlaps.length,
      text_issues: textIssues.length,
      arrow_issues: arrowIssues.length,
      pending_blocks: pendingBlocks.length,
    },
  };
}

/** Nearest edge midpoint pair between two boxes. */
function bestPorts(
  from: Box,
  to: Box,
  gap = 6,
): { a: [number, number]; b: [number, number]; horiz: boolean } {
  const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const right = dx >= 0;
    return {
      a: [right ? from.x + from.width + gap : from.x - gap, fc.y],
      b: [right ? to.x - gap : to.x + to.width + gap, tc.y],
      horiz: true,
    };
  }
  const down = dy >= 0;
  return {
    a: [fc.x, down ? from.y + from.height + gap : from.y - gap],
    b: [tc.x, down ? to.y - gap : to.y + to.height + gap],
    horiz: false,
  };
}

/**
 * Compute arrow waypoints for `straight`, `orthogonal` (elbow), or `avoid` (detours around
 * obstacle boxes so connectors don't cut through text/shapes).
 */
export function routeArrowPoints(
  from: Box,
  to: Box,
  mode: "straight" | "orthogonal" | "avoid" = "straight",
  obstacles: Box[] = [],
): [number, number][] {
  if (mode === "straight") {
    const { a, b } = bestPorts(from, to);
    return [a, b];
  }
  const { a, b, horiz } = bestPorts(from, to);
  const ortho: [number, number][] = horiz
    ? [a, [(a[0] + b[0]) / 2, a[1]], [(a[0] + b[0]) / 2, b[1]], b]
    : [a, [a[0], (a[1] + b[1]) / 2], [b[0], (a[1] + b[1]) / 2], b];
  if (mode === "orthogonal") return ortho;

  // Check if default orthogonal path hits any obstacle; if so, route above/below/side
  const hitsAny = (pts: [number, number][]) => {
    for (let i = 1; i < pts.length; i++) {
      for (const ob of obstacles) {
        if (
          segmentIntersectsRect(pts[i - 1] as [number, number], pts[i] as [number, number], ob, 10)
        ) {
          return true;
        }
      }
    }
    return false;
  };
  if (!hitsAny(ortho)) return ortho;

  const pad = 28;
  const minY = Math.min(from.y, to.y, ...obstacles.map((o) => o.y)) - pad;
  const maxY =
    Math.max(from.y + from.height, to.y + to.height, ...obstacles.map((o) => o.y + o.height)) + pad;
  const minX = Math.min(from.x, to.x, ...obstacles.map((o) => o.x)) - pad;
  const maxX =
    Math.max(from.x + from.width, to.x + to.width, ...obstacles.map((o) => o.x + o.width)) + pad;
  const candidates: [number, number][][] = [
    [a, [a[0], minY], [b[0], minY], b],
    [a, [a[0], maxY], [b[0], maxY], b],
    [a, [minX, a[1]], [minX, b[1]], b],
    [a, [maxX, a[1]], [maxX, b[1]], b],
  ];
  const clear = candidates.find((c) => !hitsAny(c));
  return clear ?? candidates[0] ?? ortho;
}

/** Recompute all arrows bound to `movedIds` so moving/resizing shapes never breaks connectors. */
export function rerouteBoundArrows(live: El[], movedIds: Set<string>): El[] {
  const byId = new Map(live.map((e) => [e.id, e]));
  const updated: El[] = [];
  for (const e of live) {
    if (e.type !== "arrow" && e.type !== "line") continue;
    const fromId = (e.startBinding as { elementId?: string } | null)?.elementId;
    const toId = (e.endBinding as { elementId?: string } | null)?.elementId;
    if (!fromId || !toId) continue;
    if (!movedIds.has(fromId) && !movedIds.has(toId)) continue;
    const fromEl = byId.get(fromId);
    const toEl = byId.get(toId);
    if (!fromEl || !toEl) continue;
    const fromBox = boxOf(fromEl as Record<string, unknown>);
    const toBox = boxOf(toEl as Record<string, unknown>);
    const pts = routeArrowPoints(fromBox, toBox, e.elbowed ? "orthogonal" : "straight");
    const [x0, y0] = pts[0] as [number, number];
    const rel = pts.map(([px, py]) => [px - x0, py - y0] as [number, number]);
    const xs = rel.map((p) => p[0]);
    const ys = rel.map((p) => p[1]);
    updated.push({
      ...e,
      x: x0,
      y: y0,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      points: rel,
    });
  }
  return updated;
}

export type AlignMode =
  | "left"
  | "center_x"
  | "right"
  | "top"
  | "center_y"
  | "bottom"
  | "distribute_h"
  | "distribute_v"
  | "row"
  | "column"
  | "grid";

/** Return `{ id → { x, y } }` patches aligning/distributing the given boxes. */
export function computeAlignment(
  items: { id: string; box: Box }[],
  mode: AlignMode,
  opts: { gap?: number; columns?: number } = {},
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (items.length < 2) return out;
  const gap = opts.gap ?? 40;
  const minX = Math.min(...items.map((i) => i.box.x));
  const maxX = Math.max(...items.map((i) => i.box.x + i.box.width));
  const minY = Math.min(...items.map((i) => i.box.y));
  const maxY = Math.max(...items.map((i) => i.box.y + i.box.height));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  if (mode === "left") for (const i of items) out.set(i.id, { x: minX, y: i.box.y });
  else if (mode === "right")
    for (const i of items) out.set(i.id, { x: maxX - i.box.width, y: i.box.y });
  else if (mode === "center_x")
    for (const i of items) out.set(i.id, { x: midX - i.box.width / 2, y: i.box.y });
  else if (mode === "top") for (const i of items) out.set(i.id, { x: i.box.x, y: minY });
  else if (mode === "bottom")
    for (const i of items) out.set(i.id, { x: i.box.x, y: maxY - i.box.height });
  else if (mode === "center_y")
    for (const i of items) out.set(i.id, { x: i.box.x, y: midY - i.box.height / 2 });
  else if (mode === "distribute_h") {
    const sorted = [...items].sort((a, b) => a.box.x - b.box.x);
    const totalW = sorted.reduce((s, i) => s + i.box.width, 0);
    const span = maxX - minX;
    const step = (span - totalW) / Math.max(1, sorted.length - 1);
    let x = minX;
    for (const i of sorted) {
      out.set(i.id, { x: Math.round(x), y: i.box.y });
      x += i.box.width + step;
    }
  } else if (mode === "distribute_v") {
    const sorted = [...items].sort((a, b) => a.box.y - b.box.y);
    const totalH = sorted.reduce((s, i) => s + i.box.height, 0);
    const span = maxY - minY;
    const step = (span - totalH) / Math.max(1, sorted.length - 1);
    let y = minY;
    for (const i of sorted) {
      out.set(i.id, { x: i.box.x, y: Math.round(y) });
      y += i.box.height + step;
    }
  } else if (mode === "row") {
    let x = minX;
    for (const i of items) {
      out.set(i.id, { x: Math.round(x), y: minY });
      x += i.box.width + gap;
    }
  } else if (mode === "column") {
    let y = minY;
    for (const i of items) {
      out.set(i.id, { x: minX, y: Math.round(y) });
      y += i.box.height + gap;
    }
  } else if (mode === "grid") {
    const cols = Math.max(1, opts.columns ?? Math.ceil(Math.sqrt(items.length)));
    const cellW = Math.max(...items.map((i) => i.box.width));
    const cellH = Math.max(...items.map((i) => i.box.height));
    items.forEach((i, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      out.set(i.id, {
        x: Math.round(minX + c * (cellW + gap)),
        y: Math.round(minY + r * (cellH + gap)),
      });
    });
  }
  return out;
}

/** Gently push overlapping boxes apart (keeps relative order, respects `gap`). */
export function resolveBoxOverlaps(
  items: { id: string; box: Box; fixed?: boolean }[],
  gap = 32,
): Map<string, { x: number; y: number }> {
  const work = items.map((i) => ({ ...i, box: { ...i.box } }));
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let i = 0; i < work.length; i++) {
      for (let j = i + 1; j < work.length; j++) {
        const a = work[i] as (typeof work)[number];
        const b = work[j] as (typeof work)[number];
        const overlapX =
          Math.min(a.box.x + a.box.width + gap, b.box.x + b.box.width + gap) -
          Math.max(a.box.x, b.box.x);
        const overlapY =
          Math.min(a.box.y + a.box.height + gap, b.box.y + b.box.height + gap) -
          Math.max(a.box.y, b.box.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        if (a.fixed && b.fixed) continue;
        const target = b.fixed ? a : b;
        if (overlapX < overlapY) {
          target.box.x += (target === b ? 1 : -1) * Math.ceil(overlapX);
        } else {
          target.box.y += (target === b ? 1 : -1) * Math.ceil(overlapY);
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  const patches = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < items.length; i++) {
    const orig = items[i] as (typeof items)[number];
    const next = work[i] as (typeof work)[number];
    if (orig.box.x !== next.box.x || orig.box.y !== next.box.y) {
      patches.set(orig.id, { x: Math.round(next.box.x), y: Math.round(next.box.y) });
    }
  }
  return patches;
}

/** Build CAD-style dimension line elements (`<── 240px ──>` or scaled units). */
export function buildDimensionLine(opts: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
  pxPerUnit?: number;
  unit?: string;
  color?: string;
  layer?: string;
}): El[] {
  const dist = Math.hypot(opts.x2 - opts.x1, opts.y2 - opts.y1);
  const unit = opts.unit ?? "px";
  const measured =
    opts.label ??
    (opts.pxPerUnit && opts.pxPerUnit > 0
      ? `${round1(dist / opts.pxPerUnit)} ${unit}`
      : `${Math.round(dist)} px`);
  const color = opts.color ?? "#495057";
  const arrow = linear("arrow", {
    points: [
      [opts.x1, opts.y1],
      [opts.x2, opts.y2],
    ],
    style: { strokeColor: color, strokeWidth: 1, roughness: 0 },
    startArrowhead: "bar",
    endArrowhead: "bar",
  }) as unknown as El;
  const mx = (opts.x1 + opts.x2) / 2;
  const my = (opts.y1 + opts.y2) / 2;
  const horizontal = Math.abs(opts.x2 - opts.x1) >= Math.abs(opts.y2 - opts.y1);
  const lbl = text(measured, mx - measured.length * 4, my + (horizontal ? -22 : -8), {
    fontSize: 14,
    font: "code",
    color,
  }) as unknown as El;
  const meta: ElementMeta = { layer: opts.layer ?? "dimensions", owner: "ai" };
  return [withMeta(arrow, meta), withMeta(lbl, meta)];
}

/** Create an Excalidraw frame element (for grouping sections & Presentation Mode slides). */
export function buildFrame(name: string, x: number, y: number, width: number, height: number): El {
  const f = shape("rectangle", x, y, width, height) as unknown as El;
  return {
    ...f,
    type: "frame",
    name,
    strokeColor: "#bbb",
    backgroundColor: "transparent",
    roundness: null,
  };
}

/** Export a board to structured Markdown (Frames → headings, MD blocks, diagrams, notes). */
export function boardToMarkdown(
  title: string,
  live: El[],
  notes: { body: string; color?: string | null; labels?: string[] }[] = [],
): string {
  const out: string[] = [`# ${title}`];
  const labels = new Map<string, string>();
  for (const e of live) {
    if (e.type === "text" && e.containerId) labels.set(e.containerId as string, e.text as string);
  }
  const frames = live
    .filter((e) => e.type === "frame")
    .sort((a, b) => (a.y as number) - (b.y as number));
  const content = live.filter(
    (e) =>
      e.type !== "frame" &&
      !(e.type === "text" && e.containerId) &&
      e.type !== "arrow" &&
      e.type !== "line",
  );
  const renderSection = (els: El[]) => {
    const sorted = [...els].sort(
      (a, b) => (a.y as number) - (b.y as number) || (a.x as number) - (b.x as number),
    );
    for (const e of sorted) {
      const cd = e.customData as { kind?: string; source?: string } | undefined;
      if (cd?.kind === "rich-block" && cd.source) {
        out.push("", cd.source.trim());
      } else if (e.type === "text" && typeof e.text === "string" && e.text.trim()) {
        out.push("", e.text.trim());
      } else if (labels.has(e.id)) {
        out.push(`- **${labels.get(e.id)}** (${e.type})`);
      }
    }
  };
  if (frames.length) {
    for (const f of frames) {
      out.push("", `## ${(f.name as string) || "Section"}`);
      renderSection(content.filter((e) => e.frameId === f.id));
    }
    const unframed = content.filter((e) => !e.frameId);
    if (unframed.length) {
      out.push("", "## Notes & Unframed Elements");
      renderSection(unframed);
    }
  } else {
    renderSection(content);
  }
  if (notes.length) {
    out.push("", "## Board Notes");
    for (const n of notes) {
      const tag = [n.color, ...(n.labels ?? [])].filter(Boolean).join(", ");
      out.push("", `> ${tag ? `**[${tag}]** ` : ""}${n.body.trim().replace(/\n/g, "\n> ")}`);
    }
  }
  return `${out.join("\n")}\n`;
}

/** Split a Markdown document by `## ` headings into clean sections for `import_markdown`. */
export function splitMarkdownSections(markdown: string): { title: string; body: string }[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const sections: { title: string; body: string[] }[] = [];
  let current: { title: string; body: string[] } | null = null;
  // inside a ``` or ~~~ fence a '#' line is code (a shell comment), not a heading
  let fence: { char: string; len: number } | null = null;
  for (const line of lines) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) {
      const run = f[1] as string;
      if (!fence) fence = { char: run.charAt(0), len: run.length };
      else if (
        run.charAt(0) === fence.char &&
        run.length >= fence.len &&
        !line.slice(f[0].length).trim()
      )
        fence = null;
    }
    const h = fence || f ? null : line.match(/^(#{1,2})\s+(.+)/);
    if (h) {
      if (current) sections.push(current);
      current = { title: (h[2] ?? "").trim(), body: [line] };
    } else {
      if (!current) current = { title: "Overview", body: [] };
      current.body.push(line);
    }
  }
  if (current) sections.push(current);
  return sections
    .map((s) => ({ title: s.title, body: s.body.join("\n").trim() }))
    .filter((s) => s.body.length > 0);
}
