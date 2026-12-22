// Markdown → SVG for the board (P1.6/P1.8, ADR 0026).
// The browser lays out the HTML in a hidden box; we then copy what it drew into plain SVG
// (text, rect, path). No <foreignObject>: it taints canvases in Safari and breaks export.
// Fonts are embedded in the SVG (an <img> can't load anything), so it looks the same everywhere,
// offline included. Every word is placed where the browser put it, which keeps RTL/mixed lines right.

import { DIAGRAM_LANGS, DIAGRAM_SELECTOR, diagramLang, renderDiagram } from "./diagram.ts";
import { ARABIC_FONT_URL, ARABIC_HAND_FONT_URL } from "./fonts.ts";
import { highlightCode, isLightColor } from "./highlight.ts";
import { loadBoardImage } from "./images.ts";
import { markdownToHtml, type TextDirection } from "./markdown.ts";
import { mathCodes, renderMath } from "./math.ts";
import { placeDiagram, toHex } from "./mermaid.ts";

export type Look = "hand-drawn" | "clean";
export type MarkdownOptions = {
  /** layout width in scene px; the height follows from the content */
  width: number;
  fontSize: number;
  color: string;
  look: Look;
  /** text direction; code is always left-to-right */
  dir: TextDirection;
  /** a fixed box height (the user dragged it); content past it is cut, with a "more" mark.
   *  Unset = the height follows the content. */
  height?: number;
};
type Rect = { x: number; y: number; w: number; h: number };
/** clickable spots of a block: links, and task checkboxes (`index` = n-th checkbox, see toggleTask) */
export type Hotspot =
  | { type: "link"; rect: Rect; href: string }
  | { type: "task"; rect: Rect; index: number; checked: boolean };
export type Rendered = { svg: string; width: number; height: number; hotspots: Hotspot[] };

type FontDef = { family: string; url: string; weight: 400 | 700; range?: string };
const FONTS: Record<"hand" | "arabic" | "arabicHand" | "clean" | "mono", FontDef[]> = {
  hand: [
    {
      family: "SabMdHand",
      url: "/excalidraw/fonts/Excalifont/Excalifont-Regular-a88b72a24fb54c9f94e3b5fdaa7481c9.woff2",
      weight: 400,
      // the chunk with Latin, digits and common punctuation (Excalidraw's own split)
      range:
        "U+20-7e,U+a0-a3,U+a5-a6,U+a8-ab,U+ad-b1,U+b4,U+b6-b8,U+ba-ff,U+131,U+152-153,U+2bc,U+2c6,U+2da,U+2dc,U+304,U+308,U+2013-2014,U+2018-201a,U+201c-201e,U+2020,U+2022,U+2024-2026,U+2030,U+2039-203a,U+20ac,U+2122,U+2212",
    },
  ],
  arabic: [
    { family: "SabMdArabic", url: ARABIC_FONT_URL(400), weight: 400 },
    { family: "SabMdArabic", url: ARABIC_FONT_URL(700), weight: 700 },
  ],
  // the Hand look: handwritten Arabic, like the board's hand-drawn fonts
  arabicHand: [
    { family: "SabMdArabicHand", url: ARABIC_HAND_FONT_URL(400), weight: 400 },
    { family: "SabMdArabicHand", url: ARABIC_HAND_FONT_URL(700), weight: 700 },
  ],
  clean: [
    { family: "SabMdClean", url: "/excalidraw/fonts/PlexArabic/PlexLatin-400.woff2", weight: 400 },
    { family: "SabMdClean", url: "/excalidraw/fonts/PlexArabic/PlexLatin-700.woff2", weight: 700 },
  ],
  mono: [
    {
      family: "SabMdMono",
      url: "/excalidraw/fonts/Cascadia/CascadiaCode-Regular.woff2",
      weight: 400,
    },
  ],
};
const ARABIC_CHARS = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;

const toBase64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

const fontData = new Map<string, Promise<string>>();
const loadFontData = (url: string) => {
  let p = fontData.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`font ${url}: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => toBase64(new Uint8Array(buf)));
    fontData.set(url, p);
    p.catch(() => fontData.delete(url));
  }
  return p;
};

const registered = new Set<string>();
async function ensureFaces(defs: FontDef[]) {
  await Promise.all(
    defs.map(async (d) => {
      const key = `${d.family}|${d.weight}|${d.url}`;
      if (registered.has(key)) return;
      const face = new FontFace(d.family, `url(${d.url}) format("woff2")`, {
        weight: String(d.weight),
        ...(d.range ? { unicodeRange: d.range } : {}),
      });
      document.fonts.add(face);
      await face.load();
      registered.add(key);
    }),
  );
}

const css = (o: MarkdownOptions, body: string, scope: string) => `
.${scope}{position:fixed;left:-100000px;top:0;width:${o.width}px;font-family:${body};font-size:${o.fontSize}px;
  line-height:1.4;color:${o.color};overflow-wrap:anywhere;font-kerning:normal;font-variant-ligatures:none}
.${scope}>:first-child{margin-top:0}.${scope}>:last-child{margin-bottom:0}
.${scope} p,.${scope} ul,.${scope} ol,.${scope} blockquote,.${scope} pre,.${scope} table{margin:0 0 .55em}
.${scope} h1,.${scope} h2,.${scope} h3,.${scope} h4,.${scope} h5,.${scope} h6{font-weight:700;line-height:1.25;margin:.5em 0 .35em}
.${scope} h1{font-size:1.75em;border-bottom:1px solid rgba(0,0,0,.18);padding-bottom:.12em}
.${scope} h2{font-size:1.4em;border-bottom:1px solid rgba(0,0,0,.14);padding-bottom:.1em}
.${scope} h3{font-size:1.2em}.${scope} h5{font-size:.9em}.${scope} h6{font-size:.85em;opacity:.8}
.${scope} ul,.${scope} ol{list-style:none;padding:0}
.${scope} ul ul,.${scope} ol ol,.${scope} ul ol,.${scope} ol ul{margin:.15em 0 0}
.${scope} li{position:relative;padding-inline-start:1.25em;margin:.12em 0}
.${scope} ol>li{padding-inline-start:1.6em}
.${scope} .md-marker{position:absolute;inset-inline-start:0}
.${scope} li[data-task]{padding-inline-start:1.45em}
.${scope} li[data-task]>p{margin:0}
.${scope} input[type=checkbox]{position:absolute;inset-inline-start:0;top:.3em;width:.95em;height:.95em;margin:0}
.${scope} blockquote{border-inline-start:.22em solid rgba(0,0,0,.2);padding-inline-start:.75em;opacity:.85}
.${scope} code{font-family:SabMdMono,SabMdArabic,monospace;font-size:.85em;background:rgba(0,0,0,.065);border-radius:4px;padding:.08em .3em}
.${scope} pre{background:rgba(0,0,0,.055);border-radius:6px;padding:.55em .75em;white-space:pre-wrap}
.${scope} pre code{background:none;padding:0;font-size:.85em}
.${scope} table{border-collapse:collapse}
.${scope} th,.${scope} td{border:1px solid rgba(0,0,0,.2);padding:.2em .55em}
.${scope} th{background:rgba(0,0,0,.05)}
.${scope} hr{border:0;border-top:2px solid rgba(0,0,0,.15);margin:.7em 0}
.${scope} a{color:#1971c2}
.${scope} .md-diagram{margin:0 0 .55em}
.${scope} .md-img{display:inline-block;vertical-align:bottom;margin:0}
.${scope} .md-img-blocked{font-style:italic}
.${scope} .md-math{display:inline-block;margin:0}
.${scope} .md-math-display{margin:0 auto .55em}
.${scope} .md-diagram-error{color:#c92a2a;font-size:.8em;margin:0 0 .2em}
.${scope} .md-alert{border-inline-start:.25em solid;border-radius:4px;padding:.35em .75em;margin:0 0 .55em}
.${scope} .md-alert>p{margin:0 0 .3em}.${scope} .md-alert>:last-child{margin-bottom:0}
.${scope} .md-alert-title{font-weight:700}
.${scope} .md-alert-note{border-color:#0969da;background:rgba(9,105,218,.08)}.${scope} .md-alert-note .md-alert-title{color:#0969da}
.${scope} .md-alert-tip{border-color:#1a7f37;background:rgba(26,127,55,.08)}.${scope} .md-alert-tip .md-alert-title{color:#1a7f37}
.${scope} .md-alert-important{border-color:#8250df;background:rgba(130,80,223,.08)}.${scope} .md-alert-important .md-alert-title{color:#8250df}
.${scope} .md-alert-warning{border-color:#9a6700;background:rgba(154,103,0,.09)}.${scope} .md-alert-warning .md-alert-title{color:#9a6700}
.${scope} .md-alert-caution{border-color:#cf222e;background:rgba(207,34,46,.08)}.${scope} .md-alert-caution .md-alert-title{color:#cf222e}
`;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** text content: also encode = : @ ( so prose like "onload=" or "javascript:" can never look like
 *  markup to the upload check (ADR 0023), which rejects instead of sanitizing */
const escText = (s: string) =>
  esc(s)
    .replace(/=/g, "&#61;")
    .replace(/:/g, "&#58;")
    .replace(/@/g, "&#64;")
    .replace(/\(/g, "&#40;");
const r1 = (n: number) => Math.round(n * 10) / 10;
const visible = (color: string) => color !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(color);

/** font ascent of `font`, to turn a text box's top into a baseline */
const ascentCache = new Map<string, { asc: number; desc: number }>();
function metrics(font: string) {
  let m = ascentCache.get(font);
  if (!m) {
    const ctx = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
    ctx.font = font;
    const t = ctx.measureText("Hg");
    m = { asc: t.fontBoundingBoxAscent, desc: t.fontBoundingBoxDescent };
    ascentCache.set(font, m);
  }
  return m;
}

function serialize(root: HTMLElement, diagrams: string[]) {
  const o = root.getBoundingClientRect();
  const shapes: string[] = [];
  const texts: string[] = [];
  const hotspots: Hotspot[] = [];
  let tasks = 0;
  const rel = (r: DOMRect) => ({
    x: r1(r.left - o.left),
    y: r1(r.top - o.top),
    w: r1(r.width),
    h: r1(r.height),
  });
  const range = document.createRange();

  const word = (node: Text, start: number, end: number, cs: CSSStyleDeclaration) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
    const s = node.data.slice(start, end);
    if (rects.length > 1 && end - start > 1) {
      // a long word wrapped across lines: place it character by character
      for (let i = start; i < end; i++) word(node, i, i + 1, cs);
      return;
    }
    const r = rects[0];
    if (!r) return;
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const { asc, desc } = metrics(font);
    const baseline = r.top - o.top + (r.height - (asc + desc)) / 2 + asc;
    const rtl = cs.direction === "rtl";
    texts.push(
      `<text x="${r1((rtl ? r.right : r.left) - o.left)}" y="${r1(baseline)}"${rtl ? ' direction="rtl" text-anchor="start"' : ""} font-family="${esc(cs.fontFamily)}" font-size="${cs.fontSize}" font-weight="${cs.fontWeight}"${cs.fontStyle !== "normal" ? ` font-style="${cs.fontStyle}"` : ""} fill="${cs.color}">${escText(s)}</text>`,
    );
  };

  const walk = (el: Element) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none") return;
    if (el.classList.contains("md-diagram")) {
      const b = rel(el.getBoundingClientRect());
      const svg = diagrams[Number((el as HTMLElement).dataset.i)];
      if (svg) shapes.push(placeDiagram(svg, b.x, b.y, b.w, b.h));
      return;
    }
    if (el !== root) {
      const block = cs.display !== "inline";
      const rects = block ? [el.getBoundingClientRect()] : Array.from(el.getClientRects());
      if (visible(cs.backgroundColor))
        for (const r of rects) {
          const b = rel(r);
          shapes.push(
            `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${parseFloat(cs.borderTopLeftRadius) || 0}" fill="${cs.backgroundColor}"/>`,
          );
        }
      if (block) {
        const b = rel(el.getBoundingClientRect());
        const side = (
          w: string,
          style: string,
          color: string,
          x: number,
          y: number,
          bw: number,
          bh: number,
        ) => {
          if (parseFloat(w) > 0 && style !== "none" && visible(color))
            shapes.push(
              `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(bw)}" height="${r1(bh)}" fill="${color}"/>`,
            );
        };
        const t = parseFloat(cs.borderTopWidth);
        const rgt = parseFloat(cs.borderRightWidth);
        const btm = parseFloat(cs.borderBottomWidth);
        const lft = parseFloat(cs.borderLeftWidth);
        side(cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor, b.x, b.y, b.w, t);
        side(
          cs.borderBottomWidth,
          cs.borderBottomStyle,
          cs.borderBottomColor,
          b.x,
          b.y + b.h - btm,
          b.w,
          btm,
        );
        side(cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor, b.x, b.y, lft, b.h);
        side(
          cs.borderRightWidth,
          cs.borderRightStyle,
          cs.borderRightColor,
          b.x + b.w - rgt,
          b.y,
          rgt,
          b.h,
        );
      }
      if (el instanceof HTMLInputElement && el.type === "checkbox") {
        const b = rel(el.getBoundingClientRect());
        // a little larger than the box, so it's easy to hit
        hotspots.push({
          type: "task",
          rect: { x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 },
          index: tasks++,
          checked: el.checked,
        });
        shapes.push(
          `<rect x="${b.x + 0.75}" y="${b.y + 0.75}" width="${b.w - 1.5}" height="${b.h - 1.5}" rx="${r1(b.w * 0.2)}" fill="${el.checked ? cs.color : "none"}" stroke="${cs.color}" stroke-width="1.5"/>`,
        );
        if (el.checked)
          shapes.push(
            `<path d="M${r1(b.x + b.w * 0.22)} ${r1(b.y + b.h * 0.52)}l${r1(b.w * 0.2)} ${r1(b.h * 0.2)} ${r1(b.w * 0.36)}-${r1(b.h * 0.42)}" fill="none" stroke="#fff" stroke-width="${r1(b.w * 0.14)}" stroke-linecap="round" stroke-linejoin="round"/>`,
          );
      }
      const tag = el.tagName;
      if (tag === "A" || tag === "DEL" || tag === "S") {
        for (const r of Array.from(el.getClientRects())) {
          const b = rel(r);
          const y = tag === "A" ? b.y + b.h * 0.86 : b.y + b.h * 0.55;
          shapes.push(
            `<rect x="${b.x}" y="${r1(y)}" width="${b.w}" height="1.2" fill="${cs.color}"/>`,
          );
          if (tag === "A") {
            const href = (el as HTMLAnchorElement).getAttribute("href");
            if (href) hotspots.push({ type: "link", rect: b, href });
          }
        }
      }
    }
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const node = child as Text;
        for (const m of node.data.matchAll(/\S+/g)) word(node, m.index, m.index + m[0].length, cs);
      } else if (child.nodeType === Node.ELEMENT_NODE) walk(child as Element);
    }
  };
  walk(root);
  return { body: shapes.join("") + texts.join(""), height: Math.ceil(o.height), hotspots };
}

/** ```mermaid / ```plantuml fences → drawings (a sized placeholder now, the SVG in serialize); errors stay
 *  visible above the code */
async function drawDiagrams(root: HTMLElement, options: MarkdownOptions, fontFamily: string) {
  const diagrams: string[] = [];
  for (const code of Array.from(root.querySelectorAll(DIAGRAM_SELECTOR))) {
    const pre = code.parentElement as HTMLElement;
    const lang = diagramLang(code);
    const r = await renderDiagram(lang, code.textContent ?? "", {
      look: options.look,
      fontFamily,
      color: options.color,
    });
    if (r.ok) {
      const avail = (pre.parentElement ?? root).clientWidth || options.width;
      const scale = Math.min(1, avail / r.width);
      const div = document.createElement("div");
      div.className = "md-diagram";
      div.dataset.i = String(diagrams.push(r.svg) - 1);
      div.style.width = `${r.width * scale}px`;
      div.style.height = `${r.height * scale}px`;
      pre.replaceWith(div);
    } else {
      const p = document.createElement("p");
      p.className = "md-diagram-error";
      p.textContent = `${DIAGRAM_LANGS[lang]}: ${r.error}`;
      pre.before(p);
    }
  }
  return diagrams;
}

/** Board images (ADR 0038) → sized placeholders, drawn like diagrams. One that can't load
 *  shows its alt text instead. */
async function drawImages(root: HTMLElement, options: MarkdownOptions, diagrams: string[]) {
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>("img.md-img"))) {
    const avail = (img.parentElement ?? root).clientWidth || options.width;
    const r = await loadBoardImage(img.getAttribute("src") ?? "", avail);
    if (!r) {
      const span = document.createElement("span");
      span.className = "md-img-blocked";
      span.dataset.transient = "1"; // maybe not uploaded yet: don't cache this render
      span.textContent = `[image: ${img.alt || "untitled"}]`;
      img.replaceWith(span);
      continue;
    }
    const box = document.createElement("span");
    box.className = "md-diagram md-img";
    box.dataset.i = String(diagrams.push(r.svg) - 1);
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    img.replaceWith(box);
  }
}

/** $math$ → an inline box, $$math$$ / ```math → a centered block; drawn like diagrams (sized in
 *  ex of the text around it). A display formula that fails keeps its code with the error above. */
async function drawMath(root: HTMLElement, options: MarkdownOptions, diagrams: string[]) {
  for (const { code, display } of mathCodes(root)) {
    const r = await renderMath(code.textContent ?? "", display, options.color);
    if (!r.ok) {
      if (display) {
        const p = document.createElement("p");
        p.className = "md-diagram-error";
        p.textContent = `Math: ${r.error}`;
        code.parentElement?.before(p);
      }
      continue;
    }
    const box = document.createElement(display ? "div" : "span");
    box.className = `md-diagram ${display ? "md-math-display" : "md-math"}`;
    box.dataset.i = String(diagrams.push(r.svg) - 1);
    box.style.width = `${r.width}ex`;
    if (display) {
      box.style.maxWidth = "100%";
      box.style.aspectRatio = `${r.width} / ${r.height}`;
    } else {
      box.style.height = `${r.height}ex`;
      box.style.verticalAlign = `${r.valign}ex`;
    }
    (display ? (code.parentElement as HTMLElement) : code).replaceWith(box);
  }
}

/** Renders Markdown to a self-contained SVG laid out at `options.width`. */
const renderCache = new Map<string, Rendered>();
const MAX_RENDER_CACHE = 40;
let renderSeq = 0;

export async function renderMarkdown(source: string, options: MarkdownOptions): Promise<Rendered> {
  const cacheKey = `${options.width}|${options.height ?? ""}|${options.fontSize}|${options.color}|${options.look}|${options.dir}|${source}`;
  const cached = renderCache.get(cacheKey);
  if (cached) {
    renderCache.delete(cacheKey);
    renderCache.set(cacheKey, cached);
    return cached;
  }
  const html = markdownToHtml(source, options.dir);
  const arabic = ARABIC_CHARS.test(source);
  const hasCode = /<code/.test(html);
  const needs = [
    ...(options.look === "clean" ? FONTS.clean : FONTS.hand),
    ...(arabic && options.look !== "clean" ? FONTS.arabicHand : []),
    // Plex for the Clean look, and for Arabic inside code (monospace stays plain)
    ...(arabic && (options.look === "clean" || hasCode) ? FONTS.arabic : []),
    ...(hasCode ? FONTS.mono : []),
  ];
  // the Arabic family is always in the stack; its file is only embedded when used
  const body =
    options.look === "clean"
      ? "SabMdClean,SabMdArabic,sans-serif"
      : "SabMdHand,SabMdArabicHand,SabMdArabic,sans-serif";
  await ensureFaces(needs);

  // Scoped style per render so concurrent pending-block renders never overwrite each other's CSS!
  const scope = `sab-md-${++renderSeq}`;
  const style = document.createElement("style");
  style.textContent = css(options, body, scope);
  const root = document.createElement("div");
  root.className = scope;
  root.dir = options.dir;
  root.innerHTML = html; // sanitized by markdownToHtml (GitHub's allowlist)
  document.head.append(style);
  document.body.append(root);
  try {
    await document.fonts.ready;
    const diagrams = await drawDiagrams(root, options, body);
    await drawMath(root, options, diagrams);
    await drawImages(root, options, diagrams);
    // light text means a dark board: GitHub's dark code colors
    await highlightCode(root, isLightColor(toHex(options.color)));
    // a diagram/math error or an image that did not load may be passing (Kroki down, upload
    // still running): such a render is returned but not cached, so the next one tries again
    const transient = root.querySelector(".md-diagram-error, [data-transient]") !== null;
    const { body: drawn, height, hotspots } = serialize(root, diagrams);
    const faces = await Promise.all(
      needs.map(
        async (d) =>
          `@font-face{font-family:${d.family};font-weight:${d.weight};src:url(data:font/woff2;base64,${await loadFontData(d.url)}) format("woff2")${d.range ? `;unicode-range:${d.range}` : ""}}`,
      ),
    );
    const width = Math.ceil(options.width);
    const fixed = options.height ? Math.max(24, Math.round(options.height)) : undefined;
    const h = fixed ?? Math.max(height, 1);
    // cut content: the SVG viewport clips it; three dots at the bottom say there is more
    const more =
      fixed && height > fixed
        ? `<rect x="${width - 30}" y="${h - 12}" width="26" height="10" rx="5" fill="${options.color}" fill-opacity="0.12"/>${[
            0, 1, 2,
          ]
            .map(
              (i) =>
                `<circle cx="${width - 23 + i * 6}" cy="${h - 7}" r="1.6" fill="${options.color}"/>`,
            )
            .join("")}`
        : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}"><style>${faces.join("")}</style>${drawn}${more}</svg>`;
    const rendered: Rendered = {
      svg,
      width,
      height: h,
      hotspots: hotspots.filter((x) => x.rect.y < h), // spots that were cut can't be clicked
    };
    if (!transient) {
      if (renderCache.size >= MAX_RENDER_CACHE) {
        const oldest = renderCache.keys().next().value;
        if (oldest) renderCache.delete(oldest);
      }
      renderCache.set(cacheKey, rendered);
    }
    return rendered;
  } finally {
    root.remove();
    style.remove();
  }
}

/** Stable id for a rendered SVG: Excalidraw file ids are content hashes. */
export async function svgFileId(svg: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(svg));
  return Array.from(new Uint8Array(digest).slice(0, 20), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export const svgDataUrl = (svg: string) =>
  `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`;
