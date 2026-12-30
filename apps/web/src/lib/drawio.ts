// Pure `.drawio` (diagrams.net / mxGraphModel XML) import & export helpers (Phase 4B).
// Zero external dependencies; strictly rejects DOCTYPE/ENTITY declarations (XXE safe).

export type SimpleElement = {
  id: string;
  type: "rectangle" | "ellipse" | "diamond" | "text" | "arrow";
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: string;
  strokeWidth?: number;
  roughness?: number;
  opacity?: number;
  points?: [number, number][];
  isDeleted?: boolean;
  startBinding?: { elementId: string; focus?: number; gap?: number } | null;
  endBinding?: { elementId: string; focus?: number; gap?: number } | null;
  [key: string]: unknown;
};

const escXml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const unescXml = (s: string) =>
  s
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");

const stripTags = (s: string) =>
  unescXml(
    s
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .trim(),
  );

function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g)) {
    const k = m[1];
    const v = m[2];
    if (k && v !== undefined) out[k] = unescXml(v);
  }
  return out;
}

/** Parse uncompressed `.drawio` XML (`<mxGraphModel>`) into Excalidraw-compatible elements. */
export function parseDrawioXml(xml: string): SimpleElement[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error("DOCTYPE/ENTITY declarations are not allowed in draw.io XML");
  }
  if (!/<mxGraphModel\b/i.test(xml)) {
    throw new Error("not a draw.io diagram (expected <mxGraphModel> or <mxfile>)");
  }
  const elements: SimpleElement[] = [];
  const centers = new Map<string, { x: number; y: number }>();

  // Match self-closing or paired <mxCell ...>...</mxCell>
  const cellRe = /<mxCell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxCell>)/gi;
  const cells: { attrs: Record<string, string>; body: string }[] = [];
  for (const m of xml.matchAll(cellRe)) {
    cells.push({ attrs: attrsOf(m[1] ?? ""), body: m[2] ?? "" });
  }

  // First pass: vertices
  for (const c of cells) {
    if (c.attrs.vertex !== "1") continue;
    const id = c.attrs.id?.replace(/[^A-Za-z0-9_-]/g, "") || `dio_${elements.length + 1}`;
    const geoMatch = /<mxGeometry\b([^>]*?)\/?\s*>/i.exec(c.body);
    const geo = attrsOf(geoMatch?.[1] ?? "");
    const x = Number(geo.x ?? 0) || 0;
    const y = Number(geo.y ?? 0) || 0;
    const width = Math.max(20, Number(geo.width ?? 140) || 140);
    const height = Math.max(20, Number(geo.height ?? 60) || 60);
    const style = c.attrs.style ?? "";
    const type: SimpleElement["type"] = /ellipse/i.test(style)
      ? "ellipse"
      : /rhombus|diamond/i.test(style)
        ? "diamond"
        : /^text;/i.test(style)
          ? "text"
          : "rectangle";
    const fillMatch = /fillColor=(#[0-9a-fA-F]{3,8})/.exec(style);
    const strokeMatch = /strokeColor=(#[0-9a-fA-F]{3,8})/.exec(style);
    const label = stripTags(c.attrs.value ?? "");

    centers.set(id, { x: x + width / 2, y: y + height / 2 });
    const base = {
      id,
      type,
      x,
      y,
      width,
      height,
      angle: 0,
      strokeColor: strokeMatch?.[1] ?? "#1e1e1e",
      backgroundColor: fillMatch?.[1] ?? "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      seed: elements.length + 1,
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      groupIds: [],
      frameId: null,
      roundness: type === "rectangle" ? { type: 3 } : null,
      boundElements: null,
      updated: Date.now(),
      link: null,
      locked: false,
    };
    elements.push(base);
    if (label && type !== "text") {
      elements.push({
        ...base,
        id: `${id}_lbl`,
        type: "text",
        x: x + 8,
        y: y + Math.max(4, height / 2 - 12),
        width: Math.max(20, width - 16),
        height: 24,
        text: label,
        originalText: label,
        fontSize: 16,
        fontFamily: 5,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: null,
      });
    } else if (type === "text") {
      (elements[elements.length - 1] as SimpleElement).text = label;
      (elements[elements.length - 1] as SimpleElement).originalText = label;
      (elements[elements.length - 1] as SimpleElement).fontSize = 16;
      (elements[elements.length - 1] as SimpleElement).fontFamily = 5;
    }
  }

  // Second pass: edges
  for (const c of cells) {
    if (c.attrs.edge !== "1") continue;
    const id = c.attrs.id?.replace(/[^A-Za-z0-9_-]/g, "") || `dio_edge_${elements.length + 1}`;
    const src = c.attrs.source ? centers.get(c.attrs.source.replace(/[^A-Za-z0-9_-]/g, "")) : null;
    const dst = c.attrs.target ? centers.get(c.attrs.target.replace(/[^A-Za-z0-9_-]/g, "")) : null;
    if (!src || !dst) continue;
    elements.push({
      id,
      type: "arrow",
      x: src.x,
      y: src.y,
      width: dst.x - src.x,
      height: dst.y - src.y,
      points: [
        [0, 0],
        [dst.x - src.x, dst.y - src.y],
      ],
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      seed: elements.length + 1,
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      groupIds: [],
      frameId: null,
      roundness: { type: 2 },
      startArrowhead: null,
      endArrowhead: "arrow",
      boundElements: null,
      updated: Date.now(),
      link: null,
      locked: false,
    });
  }
  return elements;
}

/** Export Excalidraw shapes & arrows to uncompressed `.drawio` XML. */
export function exportToDrawioXml(title: string, elements: Record<string, unknown>[]): string {
  const live = elements.filter((e) => !e.isDeleted && typeof e.id === "string");
  const cells: string[] = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];

  for (const el of live) {
    const id = escXml(String(el.id));
    const type = String(el.type ?? "");
    const x = Math.round(Number(el.x ?? 0));
    const y = Math.round(Number(el.y ?? 0));
    const w = Math.max(10, Math.round(Number(el.width ?? 120)));
    const h = Math.max(10, Math.round(Number(el.height ?? 60)));
    const stroke = typeof el.strokeColor === "string" ? el.strokeColor : "#1e1e1e";
    const bg =
      typeof el.backgroundColor === "string" && el.backgroundColor !== "transparent"
        ? el.backgroundColor
        : "none";

    if (type === "rectangle" || type === "ellipse" || type === "diamond" || type === "text") {
      const style =
        type === "ellipse"
          ? `ellipse;whiteSpace=wrap;html=1;strokeColor=${stroke};fillColor=${bg};`
          : type === "diamond"
            ? `rhombus;whiteSpace=wrap;html=1;strokeColor=${stroke};fillColor=${bg};`
            : type === "text"
              ? `text;html=1;align=left;verticalAlign=top;strokeColor=none;fillColor=none;`
              : `rounded=1;whiteSpace=wrap;html=1;strokeColor=${stroke};fillColor=${bg};`;
      const val = escXml(String(el.text ?? el.label ?? ""));
      cells.push(
        `<mxCell id="${id}" value="${val}" style="${escXml(style)}" vertex="1" parent="1"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`,
      );
    } else if (type === "arrow" || type === "line") {
      const sb = el.startBinding as { elementId?: string } | null | undefined;
      const eb = el.endBinding as { elementId?: string } | null | undefined;
      const srcAttr = sb?.elementId ? ` source="${escXml(sb.elementId)}"` : "";
      const dstAttr = eb?.elementId ? ` target="${escXml(eb.elementId)}"` : "";
      const style =
        type === "arrow"
          ? `edgeStyle=orthogonalEdgeStyle;endArrow=classic;strokeColor=${stroke};`
          : `endArrow=none;strokeColor=${stroke};`;
      cells.push(
        `<mxCell id="${id}" style="${escXml(style)}" edge="1" parent="1"${srcAttr}${dstAttr}><mxGeometry relative="1" as="geometry"/></mxCell>`,
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="Sabbora"><diagram name="${escXml(title)}"><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" page="1" pageWidth="1600" pageHeight="1000"><root>${cells.join("")}</root></mxGraphModel></diagram></mxfile>\n`;
}

/**
 * draw.io saves diagrams compressed by default: `<diagram>` holds
 * base64(deflateRaw(encodeURIComponent(<mxGraphModel …>))). Expand them so the parser sees plain
 * XML. `inflateRaw` is passed in (node:zlib on the server) to keep this module pure.
 */
export function expandCompressedDiagrams(
  xml: string,
  inflateRaw: (bytes: Uint8Array) => string,
): string {
  if (/<mxGraphModel\b/i.test(xml)) return xml;
  return xml.replace(/<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/gi, (whole, attrs, body) => {
    const text = String(body).trim();
    if (!text || text.startsWith("<")) return whole;
    try {
      const raw = inflateRaw(Uint8Array.from(Buffer.from(text, "base64")));
      return `<diagram${attrs}>${decodeURIComponent(raw)}</diagram>`;
    } catch {
      throw new Error("could not read the compressed draw.io diagram");
    }
  });
}

/**
 * Give imported elements fresh ids (draw.io ids are "2", "3"… and repeat across files and
 * imports, which made elements overwrite each other) and fresh random version nonces/seeds, so
 * collaborators' copies always take them. Labels and arrow bindings follow their shapes.
 */
export function withFreshIds(
  elements: SimpleElement[],
  makeId: () => string,
  random: () => number = Math.random,
): SimpleElement[] {
  const map = new Map<string, string>();
  for (const e of elements) map.set(e.id, makeId());
  const remap = (id: unknown) => (typeof id === "string" ? (map.get(id) ?? id) : id);
  const nonce = () => Math.floor(random() * 2 ** 31);
  return elements.map((e) => {
    const out: SimpleElement = {
      ...e,
      id: map.get(e.id) as string,
      seed: nonce(),
      versionNonce: nonce(),
      updated: Date.now(),
    };
    if (e.containerId) out.containerId = remap(e.containerId);
    if (e.startBinding)
      out.startBinding = {
        ...e.startBinding,
        elementId: remap(e.startBinding.elementId) as string,
      };
    if (e.endBinding)
      out.endBinding = { ...e.endBinding, elementId: remap(e.endBinding.elementId) as string };
    return out;
  });
}
