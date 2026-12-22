// Excalidraw libraries (ADR 0041): pure helpers shared by the API, the MCP tools and tests.
// A library item is a small group of elements people reuse (icons, shapes, stencils).

export type LibElement = Record<string, unknown> & { id: string; type: string };
export type LibraryItem = {
  id: string;
  status: "published" | "unpublished";
  elements: LibElement[];
  created: number;
  name?: string;
};
/** where installed items came from, so a whole library can be removed again */
export type LibrarySource = {
  name: string;
  url?: string;
  catalogId?: string;
  installedAt: number;
  itemIds: string[];
};
export type CatalogEntry = {
  id: string;
  name: string;
  description?: string;
  authors?: { name: string; url?: string }[];
  source: string;
  preview?: string;
  itemNames?: string[];
  created?: string;
  updated?: string;
  version?: number;
};

export const MAX_LIBRARY_ITEMS = 2000;
export const MAX_ITEM_ELEMENTS = 2000;
export const MAX_LIBRARY_BYTES = 5 * 1024 * 1024;

/** element types a library may carry; images need files a library file doesn't hold */
const ALLOWED_TYPES = new Set([
  "rectangle",
  "ellipse",
  "diamond",
  "arrow",
  "line",
  "freedraw",
  "text",
  "frame",
]);

const randomId = () => {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (const b of crypto.getRandomValues(new Uint8Array(20))) s += a[b % a.length];
  return s;
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function cleanElement(e: unknown): LibElement | null {
  if (!isObj(e) || typeof e.type !== "string" || !ALLOWED_TYPES.has(e.type)) return null;
  if (typeof e.x !== "number" || typeof e.y !== "number") return null;
  const out: LibElement = {
    ...e,
    id: typeof e.id === "string" && e.id ? e.id : randomId(),
  } as LibElement;
  // a library must never carry script links
  if (typeof out.link === "string" && !/^(https?:|mailto:|\/)/i.test(out.link.trim()))
    out.link = null;
  out.isDeleted = false;
  return out;
}

function cleanItem(raw: unknown, fallbackName?: string): LibraryItem | null {
  const els = Array.isArray(raw)
    ? raw
    : isObj(raw) && Array.isArray(raw.elements)
      ? raw.elements
      : null;
  if (!els || els.length === 0 || els.length > MAX_ITEM_ELEMENTS) return null;
  const elements = els.map(cleanElement).filter((e): e is LibElement => e !== null);
  if (elements.length === 0) return null;
  const meta = isObj(raw) ? raw : {};
  const name =
    typeof meta.name === "string" && meta.name.trim()
      ? meta.name.trim().slice(0, 200)
      : fallbackName;
  return {
    id: typeof meta.id === "string" && meta.id ? meta.id.slice(0, 64) : randomId(),
    status: meta.status === "published" ? "published" : "unpublished",
    elements,
    created: typeof meta.created === "number" ? meta.created : Date.now(),
    ...(name ? { name } : {}),
  };
}

/**
 * Reads a `.excalidrawlib` file (version 1: `library: Element[][]`, version 2:
 * `libraryItems: LibraryItem[]`) or a bare list of items, keeping only safe elements.
 */
export function parseLibraryFile(data: unknown, itemNames: string[] = []): LibraryItem[] {
  let list: unknown[] | null = null;
  if (Array.isArray(data)) list = data;
  else if (isObj(data)) {
    if (data.type !== undefined && data.type !== "excalidrawlib")
      throw new Error("not an Excalidraw library file");
    if (Array.isArray(data.libraryItems)) list = data.libraryItems;
    else if (Array.isArray(data.library)) list = data.library;
  }
  if (!list) throw new Error("not an Excalidraw library file");
  if (list.length > MAX_LIBRARY_ITEMS)
    throw new Error(`a library holds at most ${MAX_LIBRARY_ITEMS} items`);
  return list
    .map((raw, i) => cleanItem(raw, itemNames[i]))
    .filter((x): x is LibraryItem => x !== null);
}

/** a stable fingerprint of an item's drawing, to skip duplicates on install */
export function itemSignature(item: LibraryItem): string {
  const shape = item.elements.map((e) => [
    e.type,
    Math.round(Number(e.width ?? 0)),
    Math.round(Number(e.height ?? 0)),
    typeof e.text === "string" ? e.text : "",
  ]);
  return JSON.stringify(shape);
}

/** adds `incoming` in front of `existing`, skipping items already there (same id or drawing) */
export function addItems(existing: LibraryItem[], incoming: LibraryItem[]) {
  const ids = new Set(existing.map((i) => i.id));
  const sigs = new Set(existing.map(itemSignature));
  const added: LibraryItem[] = [];
  for (const item of incoming) {
    const sig = itemSignature(item);
    if (sigs.has(sig)) continue;
    const it = ids.has(item.id) ? { ...item, id: randomId() } : item;
    ids.add(it.id);
    sigs.add(sig);
    added.push(it);
  }
  const items = [...added, ...existing];
  if (items.length > MAX_LIBRARY_ITEMS)
    throw new Error(`a library holds at most ${MAX_LIBRARY_ITEMS} items`);
  return { items, added };
}

/**
 * Merges an editor save with what the server holds now, so a save from a tab that loaded
 * earlier never drops items the AI (or another tab) added meanwhile:
 * result = server − (base − local) with local items upserted, in local order first.
 */
export function mergeLibrarySave(
  server: LibraryItem[],
  baseIds: string[],
  local: LibraryItem[],
): LibraryItem[] {
  const localIds = new Set(local.map((i) => i.id));
  const removed = new Set(baseIds.filter((id) => !localIds.has(id)));
  const rest = server.filter((i) => !localIds.has(i.id) && !removed.has(i.id));
  return [...local, ...rest].slice(0, MAX_LIBRARY_ITEMS);
}

const textOf = (item: LibraryItem) =>
  item.elements
    .map((e) => (typeof e.text === "string" ? e.text : ""))
    .join(" ")
    .trim();

/** box of an item's elements (linear elements use their points) */
export function itemBox(item: LibraryItem) {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const e of item.elements) {
    const x = Number(e.x);
    const y = Number(e.y);
    const pts = Array.isArray(e.points) ? (e.points as [number, number][]) : null;
    if (pts?.length) {
      // lines rotate around the middle of their points (how Excalidraw draws them)
      const a = Number(e.angle ?? 0);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const cx = x + (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = y + (Math.min(...ys) + Math.max(...ys)) / 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      for (const [px, py] of pts) {
        const dx = x + px - cx;
        const dy = y + py - cy;
        const rx = cx + dx * cos - dy * sin;
        const ry = cy + dx * sin + dy * cos;
        x0 = Math.min(x0, rx);
        y0 = Math.min(y0, ry);
        x1 = Math.max(x1, rx);
        y1 = Math.max(y1, ry);
      }
    } else {
      // rotated shapes (e.g. a logo's tilted ellipses) cover more than their own box
      const w = Number(e.width ?? 0);
      const h = Number(e.height ?? 0);
      const a = Number(e.angle ?? 0);
      const cx = x + w / 2;
      const cy = y + h / 2;
      const hw = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
      const hh = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
      x0 = Math.min(x0, cx - hw);
      y0 = Math.min(y0, cy - hh);
      x1 = Math.max(x1, cx + hw);
      y1 = Math.max(y1, cy + hh);
    }
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** what the AI sees of an item: no raw elements */
export function describeItem(item: LibraryItem, sourceOf: Map<string, string>) {
  const box = itemBox(item);
  const text = textOf(item);
  return {
    id: item.id,
    name: item.name ?? (text ? text.slice(0, 60) : null),
    element_count: item.elements.length,
    width: Math.round(box.width),
    height: Math.round(box.height),
    ...(text ? { text: text.slice(0, 200) } : {}),
    source: sourceOf.get(item.id) ?? null,
    created: item.created,
  };
}

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** items whose name, text or source match every word of `query` */
export function searchItems(items: LibraryItem[], query: string, sourceOf: Map<string, string>) {
  const ws = words(query);
  if (ws.length === 0) return items;
  return items.filter((i) => {
    const hay = `${i.name ?? ""} ${textOf(i)} ${sourceOf.get(i.id) ?? ""}`.toLowerCase();
    return ws.every((w) => hay.includes(w));
  });
}

/** catalog libraries matching `query` (name, description, authors, item names), best first */
export function searchCatalog(entries: CatalogEntry[], query: string) {
  const ws = words(query);
  const scored = entries.map((e) => {
    const name = e.name.toLowerCase();
    const items = (e.itemNames ?? []).join(" ").toLowerCase();
    const rest =
      `${e.description ?? ""} ${(e.authors ?? []).map((a) => a.name).join(" ")}`.toLowerCase();
    let score = 0;
    for (const w of ws) {
      if (name.includes(w)) score += 3;
      else if (items.includes(w)) score += 2;
      else if (rest.includes(w)) score += 1;
      else return { e, score: -1 };
    }
    return { e, score };
  });
  return scored
    .filter((s) => s.score >= 0)
    .sort((a, b) => b.score - a.score || (b.e.updated ?? "").localeCompare(a.e.updated ?? ""))
    .map((s) => s.e);
}

/** the catalog index (`libraries.json`), keeping only well-formed entries */
export function parseCatalog(data: unknown): CatalogEntry[] {
  if (!Array.isArray(data)) throw new Error("bad library catalog");
  return data.filter(
    (e): e is CatalogEntry =>
      isObj(e) &&
      typeof e.id === "string" &&
      typeof e.name === "string" &&
      typeof e.source === "string" &&
      /^[\w.-]+\/[\w.-]+\.excalidrawlib$/.test(e.source),
  );
}

/**
 * Copies an item onto a board: new ids (groups, containers, bindings and frames remapped),
 * fresh versions, with its top-left at (x, y).
 */
export function cloneItemForBoard(
  item: LibraryItem,
  x: number,
  y: number,
  scale = 1,
): LibElement[] {
  const box = itemBox(item);
  const k = scale > 0 ? scale : 1;
  const ids = new Map(item.elements.map((e) => [e.id, randomId()]));
  const groups = new Map<string, string>();
  const group = (g: string) => {
    if (!groups.has(g)) groups.set(g, randomId());
    return groups.get(g) as string;
  };
  const remap = (id: unknown) => (typeof id === "string" ? (ids.get(id) ?? null) : null);
  const now = Date.now();
  return item.elements.map((e) => {
    const out: LibElement = {
      ...e,
      id: ids.get(e.id) as string,
      x: x + (Number(e.x) - box.x) * k,
      y: y + (Number(e.y) - box.y) * k,
      groupIds: Array.isArray(e.groupIds) ? (e.groupIds as string[]).map(group) : [],
      frameId: remap(e.frameId),
      version: 1,
      versionNonce: Math.floor(Math.random() * 2 ** 31),
      seed: Math.floor(Math.random() * 2 ** 31),
      updated: now,
      isDeleted: false,
    };
    delete out.index;
    if (k !== 1) {
      if (typeof e.width === "number") out.width = e.width * k;
      if (typeof e.height === "number") out.height = e.height * k;
      if (typeof e.fontSize === "number") out.fontSize = e.fontSize * k;
      if (typeof e.strokeWidth === "number")
        out.strokeWidth = Math.max(0.5, e.strokeWidth * Math.sqrt(k));
      if (Array.isArray(e.points))
        out.points = (e.points as [number, number][]).map(([px, py]) => [px * k, py * k]);
    }
    if ("containerId" in e) out.containerId = remap(e.containerId);
    if (Array.isArray(e.boundElements))
      out.boundElements = (e.boundElements as { id: string; type: string }[])
        .filter((b) => ids.has(b.id))
        .map((b) => ({ ...b, id: ids.get(b.id) as string }));
    for (const k of ["startBinding", "endBinding"] as const) {
      const b = e[k] as { elementId?: string } | null | undefined;
      if (b && typeof b === "object")
        out[k] =
          b.elementId && ids.has(b.elementId) ? { ...b, elementId: ids.get(b.elementId) } : null;
    }
    return out;
  });
}

/**
 * Turns board elements into a library item: bound text and arrows between them come along,
 * coordinates start at 0,0 like Excalidraw's own "Add to library".
 */
export function itemFromElements(elements: LibElement[], name?: string): LibraryItem {
  const item = cleanItem({ elements, name, status: "unpublished" });
  if (!item) throw new Error("nothing to add: pick shapes, text, lines or arrows (not images)");
  const box = itemBox(item);
  item.elements = item.elements.map((e) => ({
    ...e,
    x: Number(e.x) - box.x,
    y: Number(e.y) - box.y,
  }));
  item.created = Date.now();
  return item;
}

/** the element arrows should attach to: the biggest shape (not text or a line) */
export function anchorOf(elements: LibElement[]): LibElement | undefined {
  const area = (e: LibElement) => Math.abs(Number(e.width ?? 0) * Number(e.height ?? 0));
  const shapes = elements.filter((e) => !["text", "arrow", "line", "freedraw"].includes(e.type));
  const pool = shapes.length ? shapes : elements;
  return [...pool].sort((a, b) => area(b) - area(a))[0];
}

const GAP = 24;

type Box = { x: number; y: number; width: number; height: number };
/** the nearest place to x,y (walking out in rings) where a w×h box overlaps nothing */
export function freeSpot(
  elements: readonly { x: number; y: number; width: number; height: number; isDeleted?: boolean }[],
  x: number,
  y: number,
  w: number,
  h: number,
): { x: number; y: number } {
  const boxes: Box[] = elements
    .filter((e) => !e.isDeleted)
    .map((e) => ({
      x: Math.min(e.x, e.x + e.width),
      y: Math.min(e.y, e.y + e.height),
      width: Math.abs(e.width),
      height: Math.abs(e.height),
    }));
  const clear = (px: number, py: number) =>
    boxes.every(
      (b) =>
        px + w + GAP <= b.x ||
        b.x + b.width + GAP <= px ||
        py + h + GAP <= b.y ||
        b.y + b.height + GAP <= py,
    );
  if (clear(x, y)) return { x, y };
  const step = Math.max(40, Math.min(w, h) / 2);
  for (let ring = 1; ring <= 40; ring++) {
    const d = ring * step;
    // nearest first: the four sides of the ring, then its corners
    const tries: [number, number][] = [];
    for (let t = -ring; t <= ring; t++) {
      tries.push(
        [x + t * step, y - d],
        [x + t * step, y + d],
        [x - d, y + t * step],
        [x + d, y + t * step],
      );
    }
    tries.sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y));
    for (const [px, py] of tries) if (clear(px, py)) return { x: px, y: py };
  }
  return { x, y };
}
