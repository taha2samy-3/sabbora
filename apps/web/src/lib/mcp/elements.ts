// Excalidraw elements built on the server for the MCP tools (ADR 0034). Pure: unit tested.
// Elements come out complete (every field Excalidraw 0.18 keeps), because open editors take them
// as they are through the realtime relay, without Excalidraw's own restore step.
import { generateNKeysBetween } from "fractional-indexing";
import { analyzeMarkdownLayout, measureTextMetrics } from "./text-metrics.ts";

export type El = Record<string, unknown> & {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  index?: string | null;
};

export const FONT = { hand: 5, normal: 6, code: 8 } as const; // Excalifont, Nunito, Comic Shanns
const LINE_HEIGHT = 1.25;

const rand = () => Math.floor(Math.random() * 2 ** 31);
const newElementId = () => {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 20; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
};

type Style = {
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: "solid" | "hachure" | "cross-hatch";
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  roughness?: number;
  opacity?: number;
};

function base(type: string, x: number, y: number, width: number, height: number, s: Style = {}) {
  return {
    id: newElementId(),
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: s.strokeColor ?? "#1e1e1e",
    backgroundColor: s.backgroundColor ?? "transparent",
    fillStyle: s.fillStyle ?? "solid",
    strokeWidth: s.strokeWidth ?? 2,
    strokeStyle: s.strokeStyle ?? "solid",
    roughness: s.roughness ?? 1,
    opacity: s.opacity ?? 100,
    groupIds: [] as string[],
    frameId: null,
    index: null as string | null,
    roundness: null as null | { type: number },
    seed: rand(),
    version: 1,
    versionNonce: rand(),
    isDeleted: false,
    boundElements: null as null | { id: string; type: "text" | "arrow" }[],
    updated: Date.now(),
    link: null as string | null,
    locked: false,
  };
}

/** Font-aware text box size (supports Arabic/RTL, wide/narrow letters, and font kind). */
export function measureText(
  value: string,
  fontSize: number,
  font: "hand" | "normal" | "code" = "hand",
) {
  const m = measureTextMetrics(value, fontSize, font, LINE_HEIGHT);
  return { width: m.width, height: m.height };
}

export function shape(
  type: "rectangle" | "ellipse" | "diamond",
  x: number,
  y: number,
  width: number,
  height: number,
  style: Style = {},
) {
  const e = base(type, x, y, width, height, style);
  // rounded corners, as Excalidraw draws new rectangles and diamonds
  if (type !== "ellipse") e.roundness = { type: 3 };
  return e;
}

export function text(
  value: string,
  x: number,
  y: number,
  opts: {
    fontSize?: number;
    font?: keyof typeof FONT;
    color?: string;
    align?: "left" | "center" | "right";
    containerId?: string | null;
  } = {},
) {
  const fontSize = opts.fontSize ?? 20;
  const font = opts.font ?? "hand";
  const size = measureText(value, fontSize, font);
  return {
    ...base("text", x, y, size.width, size.height, { strokeColor: opts.color }),
    text: value,
    originalText: value,
    fontSize,
    fontFamily: FONT[opts.font ?? "hand"],
    textAlign: opts.align ?? "left",
    verticalAlign: opts.containerId ? "middle" : "top",
    containerId: opts.containerId ?? null,
    autoResize: true,
    lineHeight: LINE_HEIGHT,
  };
}

/** a label inside a shape: bound both ways, centered */
export function label(container: ReturnType<typeof shape>, value: string, fontSize = 20) {
  const t = text(value, 0, 0, {
    fontSize,
    align: "center",
    containerId: container.id,
    color: container.strokeColor,
  });
  t.x = container.x + (container.width - t.width) / 2;
  t.y = container.y + (container.height - t.height) / 2;
  container.boundElements = [...(container.boundElements ?? []), { id: t.id, type: "text" }];
  return t;
}

type Box = { id: string; x: number; y: number; width: number; height: number };
const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** where the segment from the box's center toward `to` leaves the box (plus a small gap) */
function edgePoint(b: Box, to: { x: number; y: number }, gap = 6) {
  const c = center(b);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = dx === 0 ? Number.POSITIVE_INFINITY : (b.width / 2 + gap) / Math.abs(dx);
  const sy = dy === 0 ? Number.POSITIVE_INFINITY : (b.height / 2 + gap) / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/**
 * An arrow or line through `points` (scene coordinates). With `from`/`to` boxes it starts and ends on
 * their edges and is bound to them, so it follows when they move.
 */
/** True when every segment is horizontal or vertical (what an elbow arrow draws). */
export function isOrthogonal(pts: [number, number][]) {
  if (pts.length < 2) return false;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1] as [number, number];
    const [bx, by] = pts[i] as [number, number];
    if (Math.abs(ax - bx) > 0.5 && Math.abs(ay - by) > 0.5) return false;
  }
  return true;
}

const inside = (b: Box, [x, y]: [number, number]) =>
  x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height;

/**
 * An arrow or line. With `from`/`to` and no points it runs straight between the two edges; with
 * points too (a route) it keeps them, only moving an end that sits inside its shape out to the
 * edge. `elbowed` makes it an Excalidraw elbow arrow when the route is orthogonal.
 */
export function linear(
  type: "arrow" | "line",
  opts: {
    points?: [number, number][];
    from?: Box;
    to?: Box;
    style?: Style;
    endArrowhead?: "arrow" | "triangle" | "dot" | "bar" | null;
    startArrowhead?: "arrow" | "triangle" | "dot" | "bar" | null;
    elbowed?: boolean;
  },
) {
  let pts = (opts.points ?? []).map(([x, y]) => [x, y] as [number, number]);
  if (opts.from && opts.to && pts.length < 2) {
    const a = edgePoint(opts.from, center(opts.to));
    const b = edgePoint(opts.to, center(opts.from));
    pts = [
      [a.x, a.y],
      [b.x, b.y],
    ];
  } else if (pts.length >= 2) {
    const first = pts[0] as [number, number];
    const last = pts.at(-1) as [number, number];
    if (opts.from && inside(opts.from, first)) {
      const [nx, ny] = pts[1] as [number, number];
      const p = edgePoint(opts.from, { x: nx, y: ny });
      pts[0] = [p.x, p.y];
    }
    if (opts.to && inside(opts.to, last)) {
      const [px, py] = pts.at(-2) as [number, number];
      const p = edgePoint(opts.to, { x: px, y: py });
      pts[pts.length - 1] = [p.x, p.y];
    }
  }
  if (pts.length < 2) throw new Error("an arrow or line needs two points, or from and to");
  const elbow = type === "arrow" && opts.elbowed === true && isOrthogonal(pts);
  const [x0, y0] = pts[0] as [number, number];
  const rel = pts.map(([x, y]) => [x - x0, y - y0] as [number, number]);
  const xs = rel.map((p) => p[0]);
  const ys = rel.map((p) => p[1]);
  const e = base(
    type,
    x0,
    y0,
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
    opts.style,
  );
  e.roundness = type === "arrow" && !elbow ? { type: 2 } : null;
  // elbow arrows bind to a fixed spot on the shape: its position as a 0..1 ratio of the box
  const ratio = (v: number, start: number, size: number) =>
    size > 0 ? Math.min(1, Math.max(0, (v - start) / size)) : 0.5;
  const bind = (b: Box | undefined, at: [number, number]) => {
    if (!b) return null;
    if (!elbow) return { elementId: b.id, focus: 0, gap: 6 };
    return {
      elementId: b.id,
      focus: 0,
      gap: 6,
      fixedPoint: [ratio(at[0], b.x, b.width), ratio(at[1], b.y, b.height)] as [number, number],
    };
  };
  return {
    ...e,
    points: rel,
    lastCommittedPoint: null,
    startBinding: bind(opts.from, pts[0] as [number, number]),
    endBinding: bind(opts.to, pts.at(-1) as [number, number]),
    startArrowhead: type === "arrow" ? (opts.startArrowhead ?? null) : null,
    endArrowhead:
      type === "arrow" ? (opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead) : null,
    ...(type === "arrow"
      ? elbow
        ? { elbowed: true, fixedSegments: null, startIsSpecial: null, endIsSpecial: null }
        : { elbowed: false }
      : {}),
  };
}

export function image(fileId: string, x: number, y: number, width: number, height: number) {
  return {
    ...base("image", x, y, width, height, { strokeColor: "transparent" }),
    fileId,
    status: "saved",
    scale: [1, 1],
    crop: null,
  };
}

export type MarkdownLook = "hand-drawn" | "clean";

/**
 * A Markdown block waiting for its picture: the editor of the first person who opens the board
 * renders it (Mermaid and PlantUML fences included) and saves the image (ADR 0034).
 */
export function markdownBlock(
  source: string,
  x: number,
  y: number,
  opts: {
    width?: number;
    look?: MarkdownLook;
    dir?: "auto" | "ltr" | "rtl";
    fontSize?: number;
    color?: string;
  } = {},
) {
  const width = Math.min(1600, Math.max(240, opts.width ?? 560));
  // accurate estimate using Arabic/table/code/diagram-aware analyzer until rendered
  const height = analyzeMarkdownLayout(
    source,
    width,
    opts.fontSize ?? 20,
    opts.look ?? "hand-drawn",
  ).height;
  return {
    ...image("", x, y, width, height),
    fileId: null,
    status: "pending",
    customData: {
      kind: "rich-block",
      v: 1,
      engine: "markdown",
      source,
      textFontFamily: opts.look === "clean" ? FONT.normal : FONT.hand,
      options: {
        width,
        fontSize: opts.fontSize ?? 20,
        color: opts.color ?? "#1e1e1e",
        look: opts.look ?? "hand-drawn",
        dir: opts.dir ?? "auto",
      },
      render: { width, height, hotspots: [] },
      pending: true,
    },
  };
}

/** fractional indexes after the board's last element, so new elements land on top */
export function placeOnTop<T extends { index?: string | null }>(
  existing: { index?: string | null; isDeleted?: boolean }[],
  added: T[],
): T[] {
  const last = existing
    .map((e) => e.index)
    .filter((i): i is string => typeof i === "string" && i.length > 0)
    .sort()
    .at(-1);
  const keys = generateNKeysBetween(last ?? null, null, added.length);
  return added.map((e, i) => ({ ...e, index: keys[i] as string }));
}

/** a changed copy of an element: version up, new nonce, so every merge and editor takes it */
export function bump<T extends El>(e: T, patch: Record<string, unknown>): T {
  return { ...e, ...patch, version: e.version + 1, versionNonce: rand(), updated: Date.now() };
}
