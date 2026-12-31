// Server-side board preview (ADR 0053): a schematic SVG drawn from scene elements, with no DOM
// and no Excalidraw runtime. Used when a board changes without a browser (MCP / API) so its card
// is never stale; the editor's sharper PNG replaces it the next time someone opens the board.
// Every value that reaches the markup is a number or passes through `attr()`/`text()`.

type El = Record<string, unknown>;

const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

const COLOR = /^(#[0-9a-f]{3,8}|transparent|[a-z]{3,20}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\))$/i;
/** Only plain colour tokens survive; anything else falls back. */
export function safeColor(v: unknown, fallback: string): string {
  const s = str(v).trim();
  return COLOR.test(s) ? s : fallback;
}

const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
const r2 = (n: number) => Math.round(n * 100) / 100;

type Box = { minX: number; minY: number; maxX: number; maxY: number };

function pointsOf(e: El): [number, number][] {
  const pts = Array.isArray(e.points) ? e.points : [];
  const out: [number, number][] = [];
  for (const p of pts) {
    if (Array.isArray(p) && p.length >= 2) out.push([num(p[0]), num(p[1])]);
  }
  return out;
}

function boxOf(e: El): Box {
  const x = num(e.x);
  const y = num(e.y);
  const pts = pointsOf(e);
  if (pts.length) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [px, py] of pts) {
      minX = Math.min(minX, x + px);
      minY = Math.min(minY, y + py);
      maxX = Math.max(maxX, x + px);
      maxY = Math.max(maxY, y + py);
    }
    return { minX, minY, maxX, maxY };
  }
  return { minX: x, minY: y, maxX: x + num(e.width), maxY: y + num(e.height) };
}

function rotation(e: El): string {
  const angle = num(e.angle);
  if (!angle) return "";
  const cx = num(e.x) + num(e.width) / 2;
  const cy = num(e.y) + num(e.height) / 2;
  return ` transform="rotate(${r2((angle * 180) / Math.PI)} ${r2(cx)} ${r2(cy)})"`;
}

function paint(e: El): string {
  const stroke = safeColor(e.strokeColor, "#1e1e1e");
  const bg = safeColor(e.backgroundColor, "transparent");
  const fill = bg === "transparent" ? "none" : bg;
  const sw = Math.max(0.5, Math.min(16, num(e.strokeWidth, 2)));
  const opacity = Math.max(0, Math.min(100, num(e.opacity, 100))) / 100;
  const dash =
    e.strokeStyle === "dashed"
      ? ' stroke-dasharray="8 6"'
      : e.strokeStyle === "dotted"
        ? ' stroke-dasharray="2 5"'
        : "";
  return `stroke="${escapeXml(stroke)}" fill="${escapeXml(fill)}" stroke-width="${sw}"${
    opacity < 1 ? ` opacity="${r2(opacity)}"` : ""
  }${dash} stroke-linejoin="round" stroke-linecap="round"`;
}

/** Excalidraw's filled heads; the rest ("arrow", "bar", …) draw as an open chevron here */
const FILLED_HEADS = new Set(["triangle", "dot", "circle", "diamond"]);

function arrowHead(e: El, pts: [number, number][], atEnd: boolean): string {
  if (pts.length < 2) return "";
  const [ax, ay] = atEnd ? (pts[pts.length - 2] as [number, number]) : (pts[1] as [number, number]);
  const [bx, by] = atEnd ? (pts[pts.length - 1] as [number, number]) : (pts[0] as [number, number]);
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  const size = Math.max(8, num(e.strokeWidth, 2) * 5);
  const x0 = num(e.x);
  const y0 = num(e.y);
  const p1 = [x0 + bx - ux * size - uy * size * 0.5, y0 + by - uy * size + ux * size * 0.5];
  const p2 = [x0 + bx - ux * size + uy * size * 0.5, y0 + by - uy * size - ux * size * 0.5];
  const stroke = escapeXml(safeColor(e.strokeColor, "#1e1e1e"));
  const filled = FILLED_HEADS.has(str(atEnd ? e.endArrowhead : e.startArrowhead));
  return `<path d="M${r2(p1[0] as number)} ${r2(p1[1] as number)}L${r2(x0 + bx)} ${r2(y0 + by)}L${r2(
    p2[0] as number,
  )} ${r2(p2[1] as number)}${filled ? "Z" : ""}" fill="${filled ? stroke : "none"}" stroke="${stroke}" stroke-width="${Math.max(
    1,
    num(e.strokeWidth, 2),
  )}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function renderElement(e: El): string {
  const type = str(e.type);
  const x = num(e.x);
  const y = num(e.y);
  const w = Math.max(0, num(e.width));
  const h = Math.max(0, num(e.height));
  switch (type) {
    case "rectangle":
    case "frame":
    case "magicframe":
    case "embeddable":
    case "iframe": {
      const rx = e.roundness ? Math.min(w, h) * 0.15 : 0;
      const p =
        type === "rectangle"
          ? paint(e)
          : 'stroke="#9ca3af" fill="none" stroke-width="1" stroke-dasharray="6 4"';
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${r2(rx)}" ${p}${rotation(e)}/>`;
    }
    case "image":
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" fill="#e7e5e4" stroke="#d6d3d1" stroke-width="1"${rotation(e)}/>`;
    case "ellipse":
      return `<ellipse cx="${r2(x + w / 2)}" cy="${r2(y + h / 2)}" rx="${r2(w / 2)}" ry="${r2(h / 2)}" ${paint(e)}${rotation(e)}/>`;
    case "diamond":
      return `<path d="M${r2(x + w / 2)} ${r2(y)}L${r2(x + w)} ${r2(y + h / 2)}L${r2(x + w / 2)} ${r2(
        y + h,
      )}L${r2(x)} ${r2(y + h / 2)}Z" ${paint(e)}${rotation(e)}/>`;
    case "line":
    case "arrow":
    case "freedraw": {
      const pts = pointsOf(e);
      if (pts.length < 2) return "";
      const d = pts.map(([px, py], i) => `${i ? "L" : "M"}${r2(x + px)} ${r2(y + py)}`).join("");
      const first = pts[0] as [number, number];
      const last = pts[pts.length - 1] as [number, number];
      const closed = type !== "arrow" && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1;
      const base = paint(e);
      const p = closed ? base : base.replace(/fill="[^"]*"/, 'fill="none"');
      let out = `<path d="${d}${closed ? "Z" : ""}" ${p}/>`;
      if (type === "arrow") {
        // an arrow without the field (e.g. written by a tool) gets Excalidraw's default head
        if (e.endArrowhead !== null) out += arrowHead(e, pts, true);
        if (e.startArrowhead) out += arrowHead(e, pts, false);
      }
      return out;
    }
    case "text": {
      const raw = str(e.text) || str(e.originalText);
      if (!raw.trim()) return "";
      const size = Math.max(4, Math.min(400, num(e.fontSize, 20)));
      const lh = size * Math.max(1, Math.min(3, num(e.lineHeight, 1.25)));
      const align = e.textAlign === "center" ? "middle" : e.textAlign === "right" ? "end" : "start";
      const ax = align === "middle" ? x + w / 2 : align === "end" ? x + w : x;
      const fill = escapeXml(safeColor(e.strokeColor, "#1e1e1e"));
      const lines = raw.split(/\r?\n/).slice(0, 200);
      const tspans = lines
        .map(
          (line, i) =>
            `<tspan x="${r2(ax)}" y="${r2(y + i * lh + (lh - size) / 2)}">${escapeXml(line.slice(0, 500))}</tspan>`,
        )
        .join("");
      return `<text font-family="Excalifont, Virgil, 'Segoe UI', Arial, sans-serif" font-size="${r2(
        size,
      )}" fill="${fill}" text-anchor="${align}" dominant-baseline="hanging" direction="ltr" unicode-bidi="plaintext"${rotation(
        e,
      )}>${tspans}</text>`;
    }
    default:
      return "";
  }
}

export const THUMB_MAX_ELEMENTS = 4000;

/**
 * Render live elements as an SVG fitted to `width × height` (aspect kept, padded).
 * Returns null for an empty board.
 */
export function renderThumbnailSvg(
  elements: readonly unknown[],
  opts: { width?: number; height?: number; background?: string } = {},
): string | null {
  const width = opts.width ?? 480;
  const height = opts.height ?? 300;
  const live = elements
    .filter((e): e is El => !!e && typeof e === "object" && !(e as El).isDeleted)
    .slice(0, THUMB_MAX_ELEMENTS);
  if (!live.length) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const e of live) {
    const b = boxOf(e);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  if (!Number.isFinite(minX)) return null;
  const pad = Math.max(16, Math.max(maxX - minX, maxY - minY) * 0.04);
  const vbW = Math.max(1, maxX - minX + 2 * pad);
  const vbH = Math.max(1, maxY - minY + 2 * pad);
  const bg = escapeXml(safeColor(opts.background, "#ffffff"));

  const body = live.map(renderElement).filter(Boolean).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${r2(
    minX - pad,
  )} ${r2(minY - pad)} ${r2(vbW)} ${r2(vbH)}" preserveAspectRatio="xMidYMid meet"><rect x="${r2(
    minX - pad,
  )}" y="${r2(minY - pad)}" width="${r2(vbW)}" height="${r2(vbH)}" fill="${bg}"/>${body}</svg>`;
}
