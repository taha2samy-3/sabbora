// Connection points (P1.11): the dots arrows and lines snap to: the middles of a shape's sides,
// and the ends of other lines/arrows (so lines can be joined end to end).
// Pure geometry, no Excalidraw imports, so it is unit-testable.

export type Point = { x: number; y: number };
/** where on the shape, as a ratio of its box: [0.5, 0] = middle of the top side */
export type Anchor = readonly [number, number];
export type End = "start" | "end";
/** attached to a shape's side (`at`) or to another line's end (`end`) */
export type Connection = { id: string; at?: Anchor; end?: End };
export type Connections = { start?: Connection; end?: Connection };

type Shape = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  isDeleted?: boolean;
  roundness?: { type: number; value?: number } | null;
};
type Linear = {
  x: number;
  y: number;
  points: readonly (readonly [number, number])[];
};
type Element = Shape & { points?: Linear["points"] };

export const CONNECTABLE = new Set([
  "rectangle",
  "diamond",
  "ellipse",
  "image",
  "text",
  "frame",
  "embeddable",
]);
/** top, right, bottom, left */
export const ANCHORS: readonly Anchor[] = [
  [0.5, 0],
  [1, 0.5],
  [0.5, 1],
  [0, 0.5],
];
/** an arrowhead tip sits this far outside the shape, so it touches the stroke without covering it */
export const ARROWHEAD_GAP = 2;
/** screen pixels: how close the pointer or an arrow end must be to grab a point */
export const SNAP_PX = 16;

const rotate = (p: Point, c: Point, angle: number): Point => {
  if (!angle) return p;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
};

export const isConnectable = (s: Shape) =>
  !s.isDeleted && CONNECTABLE.has(s.type) && s.width > 0 && s.height > 0;

// Excalidraw's corner radius (getCornerRadius): proportional = 25%, adaptive = 32px max
const cornerRadius = (x: number, r: Shape["roundness"]) => {
  if (!r) return 0;
  if (r.type === 3) {
    const fixed = r.value ?? 32;
    return x <= fixed / 0.25 ? x * 0.25 : fixed;
  }
  return x * 0.25;
};

/**
 * How far the visible outline is inside the box at an anchor. Only rounded diamonds have one:
 * their tip is a cubic curve with both control points on the corner, whose middle is r/4 inside.
 */
const outlineInset = (s: Shape, at: Anchor) => {
  if (s.type !== "diamond" || !s.roundness) return 0;
  const horizontal = at[1] === 0.5; // left/right tips depend on the width, top/bottom on the height
  const half = horizontal ? Math.abs(s.width) : Math.abs(s.height);
  return cornerRadius(Math.floor(half / 2) + 1, s.roundness) / 4;
};

/** scene position of an anchor, on the visible outline; with `gap`, pushed outwards from it */
export function anchorPoint(s: Shape, at: Anchor, gap = 0): Point {
  const nx = (at[0] - 0.5) * 2; // outward normal, before rotation
  const ny = (at[1] - 0.5) * 2;
  const out = gap - outlineInset(s, at);
  const p = { x: s.x + at[0] * s.width + nx * out, y: s.y + at[1] * s.height + ny * out };
  return rotate(p, { x: s.x + s.width / 2, y: s.y + s.height / 2 }, s.angle);
}

export const connectionPoints = (s: Shape) => ANCHORS.map((at) => ({ at, ...anchorPoint(s, at) }));

/** the closest connection point within `radius` of `p`, across `shapes` */
export function nearestAnchor(
  shapes: readonly Shape[],
  p: Point,
  radius: number,
  exclude?: string,
): (Connection & Point) | null {
  let best: (Connection & Point) | null = null;
  let bestD = radius * radius;
  for (const s of shapes) {
    if (s.id === exclude || !isConnectable(s)) continue;
    for (const c of connectionPoints(s)) {
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = { id: s.id, at: c.at, x: c.x, y: c.y };
      }
    }
  }
  return best;
}

export function endpoint(el: Linear, end: "start" | "end"): Point {
  const p = end === "start" ? el.points[0] : el.points[el.points.length - 1];
  return { x: el.x + (p?.[0] ?? 0), y: el.y + (p?.[1] ?? 0) };
}

/** new x/y/points/width/height with one end moved to scene point `to` (first point stays [0,0]) */
export function moveEndpoint(el: Linear, end: "start" | "end", to: Point) {
  const pts = el.points.map(([x, y]) => [x, y] as [number, number]);
  let { x, y } = el;
  if (end === "end") {
    pts[pts.length - 1] = [to.x - x, to.y - y];
  } else {
    const dx = to.x - x;
    const dy = to.y - y;
    for (const p of pts) {
      p[0] -= dx;
      p[1] -= dy;
    }
    pts[0] = [0, 0];
    x = to.x;
    y = to.y;
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    x,
    y,
    points: pts,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

export function readConnections(customData: unknown): Connections {
  const c = (customData as { connect?: Connections } | undefined)?.connect;
  return c && typeof c === "object" ? c : {};
}

const ENDS: readonly End[] = ["start", "end"];

const isLinear = (e: Element): e is Element & Linear =>
  !e.isDeleted &&
  (e.type === "arrow" || e.type === "line") &&
  Array.isArray(e.points) &&
  e.points.length >= 2;

/** every point an end can attach to on `e`: side middles of a shape, or both ends of a line */
export function targetsOf(e: Element): (Connection & Point)[] {
  if (isConnectable(e)) return connectionPoints(e).map((c) => ({ id: e.id, ...c }));
  if (isLinear(e)) return ENDS.map((end) => ({ id: e.id, end, ...endpoint(e, end) }));
  return [];
}

/** the closest target within `radius` of `p`, never on the element `exclude` itself */
export function nearestTarget(
  elements: readonly Element[],
  p: Point,
  radius: number,
  exclude?: string,
): (Connection & Point) | null {
  let best: (Connection & Point) | null = null;
  let bestD = radius * radius;
  for (const e of elements) {
    if (e.id === exclude) continue;
    for (const t of targetsOf(e)) {
      const d = (t.x - p.x) ** 2 + (t.y - p.y) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = t;
      }
    }
  }
  return best;
}

/** where an attached end belongs now, or null if its target is gone; line ends meet exactly */
export function resolveTarget(
  target: Element | undefined,
  c: Connection,
  gap: number,
): Point | null {
  if (!target) return null;
  if (c.end) return isLinear(target) ? endpoint(target, c.end) : null;
  if (c.at) return isConnectable(target) ? anchorPoint(target, c.at, gap) : null;
  return null;
}

/** what to store for a hit: the side anchor, or which end of the other line */
export const connectionFor = (t: Connection): Connection =>
  t.end ? { id: t.id, end: t.end } : { id: t.id, at: t.at };
