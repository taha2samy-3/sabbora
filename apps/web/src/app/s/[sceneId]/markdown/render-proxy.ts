// Bitmap proxy cache & decode guard for large Markdown block SVGs (BUG-9 & BUG-10).
// Excalidraw re-rasterizes large SVG files on zoom settle (~280ms per step) and Chromium can
// render oversized textures (>2048px edge / >4MP) as gray rectangles. When a block exceeds our
// threshold, we rasterize it once into a DPR-capped, decode-verified PNG data URL stored in a
// bounded LRU cache. The lossless Markdown source remains intact in element customData.

// Normal Markdown block SVGs embed self-hosted Arabic/Latin fonts (~150–300 KB), so keep the
// threshold well above font overhead: normal blocks stay crisp vector SVGs (and keep their XML
// intact in SeaweedFS for exports & font inspection). Only oversized blocks trigger a DPR-capped
// PNG proxy to guard against Chromium's gray texture box (BUG-10) and massive zoom lag (BUG-9).
export const PROXY_SVG_BYTES = 1_000_000;
export const PROXY_PIXEL_AREA = 1_500_000;
export const MAX_PROXY_EDGE = 2048;
export const MAX_PROXY_AREA = 4_000_000;
export const PROXY_CACHE_MAX_BYTES = 64 * 1024 * 1024;

export function shouldUseBitmapProxy(svgBytes: number, width: number, height: number): boolean {
  if (svgBytes >= PROXY_SVG_BYTES) return true;
  if (width * height >= PROXY_PIXEL_AREA) return true;
  return width > MAX_PROXY_EDGE || height > MAX_PROXY_EDGE;
}

/**
 * Compute target raster pixel dimensions preserving aspect ratio, capped at 2x DPR,
 * MAX_PROXY_EDGE per side, and MAX_PROXY_AREA total pixels.
 */
export function computeProxySize(
  width: number,
  height: number,
  dpr = 1,
): { width: number; height: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  let scale = Math.min(Math.max(1, dpr), 2);
  const maxEdgeScale = Math.min(MAX_PROXY_EDGE / safeW, MAX_PROXY_EDGE / safeH);
  if (scale > maxEdgeScale) scale = maxEdgeScale;
  const maxAreaScale = Math.sqrt(MAX_PROXY_AREA / (safeW * safeH));
  if (scale > maxAreaScale) scale = maxAreaScale;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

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
    return { dataURL: svgUrl, mimeType: "image/svg+xml" };
  }
}
