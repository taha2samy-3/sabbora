// Width and height of an uploaded picture, read from its header (ADR 0034). Pure: unit tested.

export function imageSize(
  bytes: Uint8Array,
  mime: string,
): { width: number; height: number } | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (mime === "image/png" && b.length >= 24)
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (mime === "image/gif" && b.length >= 10)
      return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (mime === "image/jpeg") return jpeg(b);
    if (mime === "image/webp") return webp(b);
    if (mime === "image/avif") return avif(b);
    if (mime === "image/svg+xml") return svg(b.toString("utf8", 0, Math.min(b.length, 65_536)));
  } catch {
    return null;
  }
  return null;
}

/** Read AVIF dimensions from the ISO BMFF `ispe` (Image Spatial Extents) box. */
function avif(b: Buffer) {
  const sig = Buffer.from("ispe", "ascii");
  const idx = b.indexOf(sig);
  if (idx < 0 || idx + 16 > b.length) return null;
  const width = b.readUInt32BE(idx + 8);
  const height = b.readUInt32BE(idx + 12);
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpeg(b: Buffer) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1] as number;
    const len = b.readUInt16BE(i + 2);
    // start-of-frame markers carry the size (not DHT/JPG/DAC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

function webp(b: Buffer) {
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  if (kind === "VP8 ")
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return null;
}

const UNIT_TO_PX: Record<string, number> = {
  "": 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  em: 16,
};

function svg(head: string) {
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0];
  if (!tag) return null;
  const num = (name: string) => {
    const m = new RegExp(
      `\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(px|pt|pc|in|cm|mm|em)?\\s*["']`,
      "i",
    ).exec(tag);
    if (!m?.[1]) return null;
    const scale = UNIT_TO_PX[(m[2] ?? "").toLowerCase()] ?? 1;
    return Math.round(Number(m[1]) * scale * 100) / 100;
  };
  const w = num("width");
  const h = num("height");
  if (w && h && w > 0 && h > 0) return { width: w, height: h };
  const vb = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
  return vb ? { width: Number(vb[1]), height: Number(vb[2]) } : null;
}

/** fit (w, h) inside max × max, keeping the aspect */
export function fitWithin(size: { width: number; height: number }, max: number) {
  const k = Math.min(1, max / Math.max(size.width, size.height));
  return { width: Math.round(size.width * k), height: Math.round(size.height * k) };
}
