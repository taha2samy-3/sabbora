// Upload hardening for board images: the declared type must match the bytes, and SVGs
// (which are XML documents that can carry scripts) must be inert. Pure + unit tested.

const startsWith = (b: Uint8Array, sig: number[], offset = 0) =>
  sig.every((v, i) => b[offset + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, to));

/** Detects the real image type from magic bytes (SVG: by its root element). */
export function sniffImageType(b: Uint8Array): string | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a") return "image/gif";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  if (ascii(b, 4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(b, 8, 12))) return "image/avif";
  const head = new TextDecoder().decode(b.subarray(0, 4096)).replace(/^﻿/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head))
    return "image/svg+xml";
  return null;
}

const SVG_RULES: [RegExp, string][] = [
  [/<script[\s>]/i, "scripts are not allowed"],
  [/<foreignObject[\s>]/i, "embedded HTML (foreignObject) is not allowed"],
  [/<(iframe|embed|object|audio|video)[\s>]/i, "embedded content is not allowed"],
  [/\son[a-z]+\s*=/i, "event handler attributes are not allowed"],
  [/javascript\s*:/i, "javascript: URLs are not allowed"],
  [/<!ENTITY/i, "XML entities are not allowed"],
  [/@import/i, "CSS @import is not allowed"],
  [/url\(\s*["']?\s*(https?:|\/\/)/i, "external resources are not allowed"],
  // href to anything but an in-document #anchor or an embedded raster image
  [
    /(?:xlink:)?href\s*=\s*["']\s*(?!#|data:image\/(png|jpe?g|gif|webp);)/i,
    "external links/resources are not allowed",
  ],
];

/** Returns why an SVG is unsafe to store, or null if it is inert. We reject instead of sanitizing. */
export function svgProblem(svg: string): string | null {
  for (const [re, why] of SVG_RULES) if (re.test(svg)) return why;
  return null;
}
