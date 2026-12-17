// Where things are on a board, for the MCP assistant (ADR 0039): element boxes, the board's
// bounds, free spots beside an element that overlap nothing, and how big a Markdown block will
// be before a browser has drawn it. Pure; unit tested.

export type Box = { x: number; y: number; width: number; height: number };
export type Side = "right" | "left" | "below" | "above";

type AnyEl = Record<string, unknown>;
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** The box an element covers on the canvas (arrows and lines: their points). */
export function boxOf(e: AnyEl): Box {
  const x = num(e.x);
  const y = num(e.y);
  if (
    (e.type === "arrow" || e.type === "line" || e.type === "freedraw") &&
    Array.isArray(e.points)
  ) {
    const pts = e.points as [number, number][];
    if (pts.length) {
      const xs = pts.map((p) => x + num(p[0]));
      const ys = pts.map((p) => y + num(p[1]));
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
    }
  }
  return { x, y, width: Math.abs(num(e.width)), height: Math.abs(num(e.height)) };
}

/** Boxes of what is visible: not deleted, and not a shape's label (its shape covers it). */
export function boxesOf(elements: AnyEl[]): Box[] {
  return elements.filter((e) => !e.isDeleted && !(e.type === "text" && e.containerId)).map(boxOf);
}

export function boundsOf(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

const hits = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

/**
 * A top-left corner for a `width`×`height` box that keeps `gap` from everything.
 * With `near`: on that side of it (right/left: top-aligned, sliding down past whatever is in
 * the way; below/above: left-aligned, sliding right). Without: to the right of all content.
 */
export function findSpot(
  boxes: Box[],
  width: number,
  height: number,
  opts: { near?: Box; side?: Side; gap?: number } = {},
): { x: number; y: number } {
  const gap = opts.gap ?? 48;
  const near = opts.near;
  if (!near) {
    const all = boundsOf(boxes);
    return all
      ? { x: Math.round(all.x + all.width + gap * 2), y: Math.round(all.y) }
      : { x: 0, y: 0 };
  }
  const side = opts.side ?? "right";
  let x =
    side === "right" ? near.x + near.width + gap : side === "left" ? near.x - gap - width : near.x;
  let y =
    side === "below"
      ? near.y + near.height + gap
      : side === "above"
        ? near.y - gap - height
        : near.y;
  for (let i = 0; i < 500; i++) {
    const cand = { x, y, width, height };
    const blocker = boxes.find((b) => hits(cand, b, gap - 1));
    if (!blocker) return { x: Math.round(x), y: Math.round(y) };
    if (side === "right" || side === "left") y = blocker.y + blocker.height + gap;
    else x = blocker.x + blocker.width + gap;
  }
  return findSpot(boxes, width, height, { gap }); // crowded: right of everything
}

/** The board at a glance: its bounds and two ready-made free corners. */
export function spaceOf(boxes: Box[], gap = 80) {
  const b = boundsOf(boxes);
  if (!b)
    return { empty: true, bounds: null, free: { right: { x: 0, y: 0 }, below: { x: 0, y: 0 } } };
  const r = (n: number) => Math.round(n);
  return {
    empty: false,
    bounds: { x: r(b.x), y: r(b.y), width: r(b.width), height: r(b.height) },
    free: {
      right: { x: r(b.x + b.width + gap), y: r(b.y) },
      below: { x: r(b.x), y: r(b.y + b.height + gap) },
    },
  };
}

/** Elements whose box touches `area` (for big boards: look at one region). */
export const inArea = (box: Box, area: Box) => hits(box, area, 0);

/**
 * How tall a Markdown block will be once drawn, from its source: wrapped paragraphs, headings,
 * code, tables, and room for diagrams and images. An estimate: the real size replaces it when a
 * browser renders the block.
 */
export function estimateMarkdownHeight(source: string, width: number, fontSize = 20): number {
  const line = fontSize * 1.5;
  const charsPerLine = Math.max(10, Math.floor(width / (fontSize * 0.55)));
  let h = 0;
  let fence: string | null = null;
  let fenceLines = 0;
  for (const raw of source.split("\n")) {
    const l = raw.trimEnd();
    const f = l.match(/^\s*(`{3,}|~{3,})\s*([\w-]*)/);
    if (f) {
      if (fence === null) {
        fence = f[2] ?? "";
        fenceLines = 0;
      } else {
        // a diagram is a picture; code is one line per line
        h +=
          fence === "mermaid" || fence === "plantuml"
            ? Math.min(900, Math.max(280, fenceLines * 45))
            : fence === "math"
              ? fontSize * 3
              : fenceLines * fontSize * 1.3 + fontSize;
        fence = null;
      }
      continue;
    }
    if (fence !== null) {
      fenceLines++;
      continue;
    }
    if (!l.trim()) h += fontSize * 0.6;
    else if (/^#{1,2}\s/.test(l)) h += fontSize * 2.2;
    else if (/^#{3,6}\s/.test(l)) h += fontSize * 1.8;
    else if (/^\s*\|/.test(l)) h += /^\s*\|?\s*:?-{3,}/.test(l) ? 0 : fontSize * 1.9;
    else if (/!\[[^\]]*\]\([^)]+\)/.test(l)) h += Math.min(400, width * 0.6);
    else h += Math.ceil(l.length / charsPerLine) * line;
  }
  if (fence !== null) h += fenceLines * fontSize * 1.3; // unclosed fence
  return Math.round(Math.max(80, Math.min(4000, h + fontSize)));
}
