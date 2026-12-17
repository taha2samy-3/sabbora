"use client";
// Mermaid diagrams for Markdown (spec 03 §5.1, P1.9): ```mermaid fences render as drawings.
// Mermaid (>1MB) is loaded on first use. Renders run one at a time, each with a fresh
// initialize() so settings never leak between blocks. The output is re-serialized by us:
// text and attribute values are entity-encoded (= : @ ( never look like markup to the upload
// check, ADR 0023), event attributes and non-#anchor links are dropped, foreignObject refused.

export type DiagramLook = "hand-drawn" | "clean";
export type DiagramResult =
  { ok: true; svg: string; width: number; height: number } | { ok: false; error: string };

type Mermaid = typeof import("mermaid").default;
let loading: Promise<Mermaid> | null = null;
const load = () => {
  loading ??= import("mermaid").then((m) => m.default);
  return loading;
};

let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, Promise<DiagramResult>>();

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/=/g, "&#61;")
    .replace(/:/g, "&#58;")
    .replace(/@/g, "&#64;")
    .replace(/\(/g, "&#40;");

/** any CSS color (lab(), oklch(), names…) as #rrggbb, which is all Mermaid's theme understands */
export function toHex(color: string) {
  const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!c) return "#1e1e1e";
  c.fillStyle = "#1e1e1e";
  c.fillStyle = color;
  c.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = c.getImageData(0, 0, 1, 1).data;
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** a short stable hash, for ids that differ per diagram but not per render */
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** our own XML serializer: only inert markup survives */
function serializeSafe(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE)
    return esc((node as Text).data);
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const tag = el.tagName;
  if (/^(script|foreignObject|iframe|embed|object|audio|video|image)$/i.test(tag)) return "";
  let attrs = "";
  for (const a of Array.from(el.attributes)) {
    const name = a.name;
    if (/^on/i.test(name)) continue;
    if (/(^|:)href$/i.test(name) && !a.value.startsWith("#")) continue;
    attrs += ` ${name}="${esc(a.value)}"`;
  }
  const inner = Array.from(el.childNodes).map(serializeSafe).join("");
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

/** parse an engine's SVG and re-serialize it inert, sized by its viewBox (no width/height) */
export function inertSvg(svg: string): DiagramResult {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.tagName !== "svg" || doc.querySelector("parsererror"))
    return { ok: false, error: "the engine produced no drawing" };
  if (root.getElementsByTagName("foreignObject").length)
    return { ok: false, error: "this diagram needs HTML labels, which are not allowed" };
  const vb = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const width = vb[2] ?? 0;
  const height = vb[3] ?? 0;
  if (!(width > 0 && height > 0)) return { ok: false, error: "empty diagram" };
  for (const a of ["width", "height", "style"]) root.removeAttribute(a);
  return { ok: true, svg: serializeSafe(root), width, height };
}

/**
 * Render Mermaid `source` to an inert SVG string (root <svg> with a viewBox, no width/height:
 * the caller places it). `fontFamily` should be loaded in the document already, so Mermaid
 * measures labels with the font they will be drawn in.
 */
export function renderMermaid(
  source: string,
  opts: { look: DiagramLook; fontFamily: string; color: string },
): Promise<DiagramResult> {
  const color = toHex(opts.color);
  const key = `${opts.look}|${opts.fontFamily}|${color}|${source}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const id = `sabmm-${hash(key)}`;
  const run = queue.then(async (): Promise<DiagramResult> => {
    const mermaid = await load();
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict", // no click callbacks, no HTML in labels
        htmlLabels: false, // no <foreignObject> (the upload check refuses it)
        deterministicIds: true,
        deterministicIDSeed: id,
        handDrawnSeed: 1, // same source, same drawing
        maxTextSize: 50_000,
        maxEdges: 1_000,
        look: opts.look === "hand-drawn" ? "handDrawn" : "classic",
        theme: "neutral",
        fontFamily: opts.fontFamily,
        themeVariables: {
          fontFamily: opts.fontFamily,
          primaryTextColor: color,
          textColor: color,
          lineColor: color,
        },
      });
      const { svg } = await mermaid.render(id, source);
      return inertSvg(svg);
    } catch (e) {
      const msg = (e as Error).message?.split("\n").slice(0, 3).join(" ") || "invalid diagram";
      return { ok: false, error: msg };
    } finally {
      // Mermaid leaves its scratch element behind when a render fails
      document.getElementById(`d${id}`)?.remove();
      document.getElementById(id)?.remove();
    }
  });
  queue = run.catch(() => {});
  cache.set(key, run);
  if (cache.size > 100) cache.delete(cache.keys().next().value as string);
  return run;
}

/** place a rendered diagram at (x, y) with size (w, h) inside another SVG */
export const placeDiagram = (svg: string, x: number, y: number, w: number, h: number) =>
  svg.replace(/^<svg/, `<svg x="${x}" y="${y}" width="${w}" height="${h}"`);
