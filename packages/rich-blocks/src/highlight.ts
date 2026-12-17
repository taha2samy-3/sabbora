"use client";
// Code colors for Markdown (spec 01 §3, P1.14): Shiki with GitHub's light/dark themes. Shiki, the
// themes and each language load on first use (the JavaScript regex engine: no WASM). Tokens
// become <span style="color"> made by us (text set with textContent), so blocks place each word in
// its color and notes show it as is.
import type { HighlighterCore } from "shiki/core";

const MAX_CODE = 20_000; // characters: longer code stays plain

let core: Promise<HighlighterCore> | null = null;
const load = () => {
  core ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, light, dark] =
      await Promise.all([
        import("shiki/core"),
        import("shiki/engine/javascript"),
        import("shiki/themes/github-light.mjs"),
        import("shiki/themes/github-dark.mjs"),
      ]);
    return createHighlighterCore({
      themes: [light.default, dark.default],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  })();
  return core;
};

/** Colors every `pre > code.language-*` under `root` (in place). `dark`: the text is light. */
export async function highlightCode(root: HTMLElement, dark: boolean): Promise<void> {
  const codes = Array.from(root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]'));
  if (!codes.length) return;
  try {
    const [{ bundledLanguages }, hl] = await Promise.all([import("shiki/langs"), load()]);
    for (const code of codes) {
      const text = code.textContent ?? "";
      const lang = Array.from(code.classList)
        .map((c) => c.replace(/^language-/, "").toLowerCase())
        .find((l) => Object.hasOwn(bundledLanguages, l));
      if (!lang || text.length > MAX_CODE) continue;
      if (!hl.getLoadedLanguages().includes(lang))
        await hl.loadLanguage(bundledLanguages[lang as keyof typeof bundledLanguages]);
      const { tokens } = hl.codeToTokens(text.replace(/\n$/, ""), {
        lang,
        theme: dark ? "github-dark" : "github-light",
      });
      const out = document.createDocumentFragment();
      tokens.forEach((line, i) => {
        if (i) out.append("\n");
        for (const t of line) {
          const span = document.createElement("span");
          span.textContent = t.content;
          if (t.color) span.style.color = t.color;
          if ((t.fontStyle ?? 0) & 1) span.style.fontStyle = "italic";
          if ((t.fontStyle ?? 0) & 2) span.style.fontWeight = "700";
          out.append(span);
        }
      });
      code.replaceChildren(out);
      code.dataset.highlighted = lang;
    }
  } catch (e) {
    console.warn("[markdown] code colors failed", e); // the code stays readable, just plain
  }
}

/** is this CSS color light (so code on it should use the dark theme)? */
export function isLightColor(hex: string) {
  const m = hex.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x ?? "0", 16) / 255) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
}
