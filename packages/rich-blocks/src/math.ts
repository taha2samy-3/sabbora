"use client";
import type { LiteElement } from "@mathjax/src/js/adaptors/lite/Element.js";
// Math in Markdown (spec 01 §3, P1.9): $inline$, $$display$$ and ```math, drawn by MathJax 4 as
// SVG paths (no fonts, no foreignObject). MathJax and its font load on first use; rarer glyph
// sets (double-struck, script…) load when a formula needs them. The SVG goes through the same
// inert serializer as diagrams (see mermaid.ts).
import type { MathDocument } from "@mathjax/src/js/core/MathDocument.js";
import { inertSvg, toHex } from "./mermaid.ts";

export type MathResult =
  | {
      ok: true;
      svg: string; // root <svg> with a viewBox, no size
      /** size and baseline offset in ex of the surrounding text */
      width: number;
      height: number;
      valign: number;
    }
  | { ok: false; error: string };

const MAX_TEX = 5_000;

type Engine = {
  doc: MathDocument<LiteElement, unknown, unknown>;
  html: (node: LiteElement) => string;
};
let engine: Promise<Engine> | null = null;
const load = () => {
  engine ??= (async () => {
    const [
      { mathjax },
      { TeX },
      { SVG },
      { liteAdaptor },
      { RegisterHTMLHandler },
      ,
      ,
      { MathJaxNewcmFont },
    ] = await Promise.all([
      import("@mathjax/src/js/mathjax.js"),
      import("@mathjax/src/js/input/tex.js"),
      import("@mathjax/src/js/output/svg.js"),
      import("@mathjax/src/js/adaptors/liteAdaptor.js"),
      import("@mathjax/src/js/handlers/html.js"),
      import("@mathjax/src/js/input/tex/base/BaseConfiguration.js"),
      import("@mathjax/src/js/input/tex/ams/AmsConfiguration.js"),
      import("@mathjax/mathjax-newcm-font/js/svg.js"),
    ]);
    // the font's extra glyph sets, by name only (nothing else can be loaded this way)
    mathjax.asyncLoad = (file: string) => {
      const m = file.match(/svg\/dynamic\/([\w-]+)\.js$/);
      if (!m) return Promise.reject(new Error(`MathJax may not load ${file}`));
      return import(`@mathjax/mathjax-newcm-font/js/svg/dynamic/${m[1]}.js`);
    };
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const doc = mathjax.document("", {
      InputJax: new TeX({ packages: ["base", "ams"] }),
      OutputJax: new SVG({
        fontCache: "none", // plain paths: no <use> to resolve
        fontData: MathJaxNewcmFont,
        linebreaks: { inline: false }, // one SVG per formula
      }),
    }) as unknown as MathDocument<LiteElement, unknown, unknown>;
    return { doc, html: (node) => adaptor.outerHTML(node) };
  })();
  return engine;
};

let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, Promise<MathResult>>();

const ex = (s: string | undefined) => Number.parseFloat((s ?? "").replace(/ex$/, "")) || 0;

/** TeX → an inert SVG sized in ex (one conversion at a time: MathJax's document is shared) */
export function renderMath(tex: string, display: boolean, color: string): Promise<MathResult> {
  const hex = toHex(color);
  const key = `${display ? "D" : "I"}|${hex}|${tex}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const run = queue.then(async (): Promise<MathResult> => {
    if (tex.length > MAX_TEX) return { ok: false, error: "the formula is too long" };
    try {
      const { doc, html } = await load();
      const node = (await (
        doc as unknown as {
          convertPromise: (t: string, o: { display: boolean }) => Promise<LiteElement>;
        }
      ).convertPromise(tex, { display })) as LiteElement;
      const out = html(node);
      const error = out.match(/data-mjx-error="([^"]*)"/)?.[1];
      if (error) return { ok: false, error: error.replace(/&quot;/g, '"').replace(/&amp;/g, "&") };
      const svg = out.match(/<svg[\s\S]*<\/svg>/)?.[0];
      if (!svg) return { ok: false, error: "MathJax produced no drawing" };
      const width = ex(svg.match(/\swidth="([^"]+)"/)?.[1]);
      const height = ex(svg.match(/\sheight="([^"]+)"/)?.[1]);
      const valign = ex(svg.match(/vertical-align:\s*(-?[\d.]+)ex/)?.[1]);
      // TeX source copies in data-* attributes are dropped; the color is fixed (an <img> or a
      // nested <svg> has no CSS color to inherit)
      const inert = inertSvg(
        svg.replace(/\sdata-[\w-]+="[^"]*"/g, "").replace(/currentColor/g, hex),
      );
      if (!inert.ok) return inert;
      return { ok: true, svg: inert.svg, width, height, valign };
    } catch (e) {
      return { ok: false, error: (e as Error).message?.split("\n")[0] || "invalid formula" };
    }
  });
  queue = run.catch(() => {});
  cache.set(key, run);
  if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  return run;
}

/** `code.language-math` elements under `root`: inline ones (not in a <pre>) and display ones */
export const mathCodes = (root: ParentNode) =>
  Array.from(root.querySelectorAll<HTMLElement>("code.language-math")).map((code) => ({
    code,
    display: code.parentElement?.tagName === "PRE",
  }));
