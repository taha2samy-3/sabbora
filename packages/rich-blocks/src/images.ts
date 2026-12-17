// Images inside Markdown (ADR 0038). Only images uploaded to a board are shown: they are
// same-origin, permission-checked and already passed the upload checks. Anything else (a link
// to another site) is replaced by its alt text, because loading it would tell that site who
// opened the board, and because a block is an SVG that can't load anything anyway.

/** A board file path: /api/scenes/<scene>/files/<file> */
const BOARD_FILE = /^\/api\/scenes\/[A-Za-z0-9_-]{1,64}\/files\/[A-Za-z0-9_-]{8,128}$/;

/** The board-file path an image `src` points to, or null if it may not be shown. */
export function boardImagePath(src: string | undefined | null, origin?: string): string | null {
  if (!src) return null;
  const s = src.trim();
  if (BOARD_FILE.test(s)) return s;
  if (!origin) return null;
  try {
    const u = new URL(s);
    if (u.origin !== origin || u.search || u.hash) return null;
    return BOARD_FILE.test(u.pathname) ? u.pathname : null;
  } catch {
    return null;
  }
}

/** The Markdown for an uploaded image. Brackets in the name would end the alt text early. */
export const imageMarkdown = (name: string, path: string) =>
  `![${
    name
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[[\]\\]/g, "")
      .trim() || "image"
  }](${path})`;

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export type LoadedImage = { svg: string; width: number; height: number };
const cache = new Map<string, Promise<LoadedImage | null>>();

/**
 * A board image as a small SVG wrapper (`<svg><image href="data:…"/></svg>`), sized to fit
 * `maxWidth`. The pixels go through a canvas: kept at twice the shown size at most (sharp when
 * zoomed, not megabytes per block), and always PNG or JPEG, the only embedded types a board
 * SVG may carry. Browser only; cached per path and width.
 */
export function loadBoardImage(path: string, maxWidth: number): Promise<LoadedImage | null> {
  const key = `${path}@${Math.round(maxWidth)}`;
  let p = cache.get(key);
  if (!p) {
    p = load(path, maxWidth).catch(() => null);
    cache.set(key, p);
    void p.then((r) => {
      if (!r) cache.delete(key); // a failed load is retried next time
    });
  }
  return p;
}

async function load(path: string, maxWidth: number): Promise<LoadedImage | null> {
  const res = await fetch(path, { credentials: "same-origin" });
  if (!res.ok) return null;
  const blob = await res.blob();
  if (!blob.type.startsWith("image/") || blob.size > MAX_IMAGE_BYTES) return null;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const nw = img.naturalWidth || 300;
    const nh = img.naturalHeight || 150;
    const scale = Math.min(1, maxWidth / nw);
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const vector = blob.type === "image/svg+xml";
    const px = vector ? 2 : Math.min(2, nw / w); // never upscale a photo
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * px));
    canvas.height = Math.max(1, Math.round(h * px));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data =
      blob.type === "image/jpeg"
        ? canvas.toDataURL("image/jpeg", 0.9)
        : canvas.toDataURL("image/png");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><image href="${data}" width="${w}" height="${h}" preserveAspectRatio="none"/></svg>`;
    return { svg, width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}
