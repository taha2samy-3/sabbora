// Bitmap proxy for very heavy Markdown block SVGs (BUG-9), drawing quality first (plan 0004 A1).
//
// History: PR #8 rasterized every block over 1.5 MP or 2048 px into a PNG capped at 2048 px /
// 4 MP, and that PNG was uploaded under the SVG's content-hash file id. Long blocks became blurry
// for everyone, forever (the files route keeps the first upload and caches it a year).
//
// Now:
// - the board ALWAYS stores the SVG: `persistableFile()` hands the upload the vector source
//   behind any on-screen proxy;
// - only SVGs of 1 MB and more (huge embedded images/fonts) get an on-screen proxy at all; size
//   alone no longer does, since smooth-zoom already scales the cached drawing while zooming;
// - the proxy is sharp: up to 4x the block size (2x DPR, at least 2x), 8192 px / 16 MP budget.
export const PROXY_SVG_BYTES = 1_000_000;
export const MAX_PROXY_EDGE = 8192;
export const MAX_PROXY_AREA = 16_000_000;
export const PROXY_CACHE_MAX_BYTES = 96 * 1024 * 1024;

export function shouldUseBitmapProxy(svgBytes: number, _width?: number, _height?: number): boolean {
  return svgBytes >= PROXY_SVG_BYTES;
}

/**
 * Target raster pixel dimensions preserving aspect ratio: 2x the device pixel ratio (and at
 * least 2x, so zooming in stays sharp on 1x screens), capped at 4x, MAX_PROXY_EDGE per side and
 * MAX_PROXY_AREA total pixels.
 */
export function computeProxySize(
  width: number,
  height: number,
  dpr = 1,
): { width: number; height: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  let scale = Math.min(Math.max(2, 2 * Math.max(1, dpr)), 4);
  const maxEdgeScale = Math.min(MAX_PROXY_EDGE / safeW, MAX_PROXY_EDGE / safeH);
  if (scale > maxEdgeScale) scale = maxEdgeScale;
  const maxAreaScale = Math.sqrt(MAX_PROXY_AREA / (safeW * safeH));
  if (scale > maxAreaScale) scale = maxAreaScale;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Marks block SVGs rendered since plan 0004 (A1). Older boards may hold a blurry PNG stored under
 * the plain SVG's hash id (and the files route keeps the first upload): the mark gives the sharp
 * re-render a new content-hash id, so it is stored next to the old file instead of being dropped.
 */
export const BLOCK_SVG_MARK = "<!-- sab-block v2 -->";
export const stampBlockSvg = (svg: string) =>
  svg.includes(BLOCK_SVG_MARK) ? svg : svg.replace(/<\/svg>\s*$/, `${BLOCK_SVG_MARK}</svg>`);

/** Bounded LRU cache measured by approximate UTF-16/base64 byte size. */
export class LruByteCache<V> {
  private readonly map = new Map<string, { value: V; bytes: number }>();
  private totalBytes = 0;
  private readonly maxBytes: number;

  constructor(maxBytes = PROXY_CACHE_MAX_BYTES) {
    this.maxBytes = maxBytes;
  }

  get size() {
    return this.map.size;
  }

  get bytes() {
    return this.totalBytes;
  }

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    // refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, bytes: number): void {
    const safeBytes = Math.max(0, bytes);
    const existing = this.map.get(key);
    if (existing) {
      this.totalBytes -= existing.bytes;
      this.map.delete(key);
    }
    if (safeBytes > this.maxBytes) return;
    while (this.totalBytes + safeBytes > this.maxBytes && this.map.size > 0) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) this.totalBytes -= oldest.bytes;
      this.map.delete(oldestKey);
    }
    this.map.set(key, { value, bytes: safeBytes });
    this.totalBytes += safeBytes;
  }

  clear(): void {
    this.map.clear();
    this.totalBytes = 0;
  }
}

const proxyCache = new LruByteCache<{ dataURL: string; mimeType: "image/png" }>();

/** file id → the SVG behind an on-screen proxy (what is uploaded and stored) */
const proxySources = new Map<string, string>();

/** true when this file id shows an on-screen proxy made in this tab */
export const isOnScreenProxy = (fileId: string) => proxySources.has(fileId);

/**
 * What to upload for a board file: the vector SVG behind an on-screen proxy, else the file as
 * it is. A proxy PNG must never be stored under its SVG's content-hash id.
 */
export function persistableFile<F extends { dataURL: string; mimeType: string }>(
  fileId: string,
  file: F,
): F | { dataURL: string; mimeType: "image/svg+xml" } {
  const svg = proxySources.get(fileId);
  return svg ? { dataURL: svg, mimeType: "image/svg+xml" } : file;
}

async function drawSvgToPng(
  svgUrl: string,
  width: number,
  height: number,
  dpr: number,
): Promise<string> {
  const target = computeProxySize(width, height, dpr);
  const img = new Image();
  img.decoding = "sync";
  img.src = svgUrl;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  ctx.drawImage(img, 0, 0, target.width, target.height);
  const pngUrl = canvas.toDataURL("image/png");
  // verify PNG decodes cleanly before trusting it (BUG-10 guard)
  const check = new Image();
  check.src = pngUrl;
  await check.decode();
  return pngUrl;
}

/**
 * Returns a cached PNG proxy for large/heavy SVGs, or falls back to the original SVG data URL.
 * Retries once at 1x DPR if the first decode/raster attempt fails.
 */
export async function resolveBlockDisplayAsset(
  cacheKey: string,
  svgUrl: string,
  svgBytes: number,
  width: number,
  height: number,
): Promise<{ dataURL: string; mimeType: "image/svg+xml" | "image/png" }> {
  if (!shouldUseBitmapProxy(svgBytes, width, height) || typeof document === "undefined") {
    return { dataURL: svgUrl, mimeType: "image/svg+xml" };
  }
  proxySources.set(cacheKey, svgUrl);
  const hit = proxyCache.get(cacheKey);
  if (hit) return hit;

  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  try {
    const pngUrl = await drawSvgToPng(svgUrl, width, height, dpr);
    const out = { dataURL: pngUrl, mimeType: "image/png" as const };
    proxyCache.set(cacheKey, out, pngUrl.length);
    return out;
  } catch {
    if (dpr > 1) {
      try {
        const pngUrl = await drawSvgToPng(svgUrl, width, height, 1);
        const out = { dataURL: pngUrl, mimeType: "image/png" as const };
        proxyCache.set(cacheKey, out, pngUrl.length);
        return out;
      } catch {
        // fall through to original SVG
      }
    }
    proxySources.delete(cacheKey);
    return { dataURL: svgUrl, mimeType: "image/svg+xml" };
  }
}
