// Markdown for text on the board (P1.8, spec 01): GFM → sanitized HTML, and detecting Markdown.
// Pure (no DOM), so it runs in tests and, later, on the server. Layout to SVG is client-side.
import type { Element, ElementContent, Root, RootContent } from "hast";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { boardImagePath } from "./images.ts";

export const MAX_MARKDOWN_SOURCE = 100_000; // spec 00 §3

const BLOCKS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "blockquote",
  "td",
  "th",
  "summary",
]);

export type TextDirection = "auto" | "ltr" | "rtl";

/**
 * After sanitizing: give text blocks the chosen direction ("auto" = each paragraph from its first
 * strong letter, so Arabic flows right-to-left), keep code left-to-right whatever the choice, and
 * write list bullets/numbers as real text: the SVG serializer only sees the DOM, and CSS list
 * markers are not in it.
 */
const ALERTS = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};
type AlertKind = keyof typeof ALERTS;

/**
 * GitHub alerts: a blockquote starting with [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION]
 * (optionally followed by `-` collapsed or `+` expanded and/or a custom title) becomes a titled
 * box (`div.md-alert.md-alert-<kind>`, or interactive `details.md-alert` when foldable). Anything
 * else stays a normal quote. With `box` off (notes: the note's own level is its kind) the marker
 * is dropped and it stays a plain quote, so there is no "note inside a note".
 */
function toAlert(quote: Element, box: boolean): boolean {
  const first = quote.children.find((c): c is Element => c.type === "element");
  const text = first?.tagName === "p" ? first.children[0] : undefined;
  if (!first || text?.type !== "text") return false;
  const m = /^\s*\[!(note|tip|important|warning|caution)\]([+-])?[ \t]*/i.exec(text.value);
  if (!m) return false;
  const kind = (m[1] as string).toLowerCase() as AlertKind;
  const fold = m[2] as "-" | "+" | undefined;
  let customTitle = "";
  if (fold === "-" || fold === "+") {
    const rest = text.value.slice(m[0].length);
    const nl = rest.indexOf("\n");
    customTitle = (nl === -1 ? rest : rest.slice(0, nl)).trim();
    text.value = nl === -1 ? "" : rest.slice(nl + 1);
  } else {
    text.value = text.value.slice(m[0].length).replace(/^\n/, "");
  }
  // drop the line break remark-breaks left after the marker, and the paragraph if now empty
  if (!text.value && first.children[1]?.type === "element" && first.children[1].tagName === "br")
    first.children.splice(0, 2);
  else if (!text.value) first.children.shift();
  while (first.children[0]?.type === "text" && !first.children[0].value.trim())
    first.children.shift();
  if (first.children.length === 0) quote.children.splice(quote.children.indexOf(first), 1);
  if (!box) return false;
  const titleText = customTitle || ALERTS[kind];
  if (fold === "-" || fold === "+") {
    quote.tagName = "details";
    quote.properties = {
      className: ["md-alert", `md-alert-${kind}`, "md-alert-foldable"],
      ...(fold === "+" ? { open: true } : {}),
    };
    quote.children.unshift({
      type: "element",
      tagName: "summary",
      properties: { className: ["md-alert-title"] },
      children: [{ type: "text", value: titleText }],
    });
  } else {
    quote.tagName = "div";
    quote.properties = { className: ["md-alert", `md-alert-${kind}`] };
    quote.children.unshift({
      type: "element",
      tagName: "p",
      properties: { className: ["md-alert-title"] },
      children: [{ type: "text", value: titleText }],
    });
  }
  return true;
}

const isMath = (e: Element) =>
  e.tagName === "code" &&
  Array.isArray(e.properties.className) &&
  e.properties.className.includes("language-math");
const textOf = (e: Element): string =>
  e.children
    .map((c) => (c.type === "text" ? c.value : c.type === "element" ? textOf(c) : ""))
    .join("");

function rehypeBoardLayout({ dir, alerts }: { dir: TextDirection; alerts: boolean }) {
  const walk = (node: Root | Element) => {
    const children = node.children as (RootContent | ElementContent)[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as RootContent | ElementContent;
      if (child.type !== "element") continue;
      // GitHub's rule for $inline$ math: no space just inside the dollars, so "costs $5 and $10"
      // stays text
      if (node.type === "element" && node.tagName !== "pre" && isMath(child)) {
        const tex = textOf(child);
        if (/^\s|\s$/.test(tex)) {
          children[i] = { type: "text", value: `$${tex}$` };
          continue;
        }
      }
      if (child.tagName === "blockquote" && toAlert(child, alerts)) child.properties.dir = dir;
      if (BLOCKS.has(child.tagName)) child.properties.dir = dir;
      if (child.tagName === "pre" || child.tagName === "code") child.properties.dir = "ltr";
      if (child.tagName === "ul" || child.tagName === "ol") {
        let n = Number(child.properties.start ?? 1);
        for (const li of child.children) {
          if (li.type !== "element" || li.tagName !== "li") continue;
          const isTask = li.children.some(
            (c) =>
              c.type === "element" &&
              (c.tagName === "input" ||
                (c.tagName === "p" &&
                  c.children[0]?.type === "element" &&
                  c.children[0].tagName === "input")),
          );
          if (isTask) li.properties.dataTask = "";
          else
            li.children.unshift({
              type: "element",
              tagName: "span",
              properties: { className: ["md-marker"], ariaHidden: "true" },
              children: [{ type: "text", value: child.tagName === "ol" ? `${n++}.` : "•" }],
            });
        }
      }
      walk(child);
    }
  };
  return (tree: Root) => walk(tree);
}

/** Images (ADR 0038): a board file is kept (path only, lazy); anything else becomes its alt
 *  text, so the browser never asks another site for it. */
function rehypeImages() {
  const walk = (node: Root | Element) => {
    const children = node.children as (RootContent | ElementContent)[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as RootContent | ElementContent;
      if (child.type !== "element") continue;
      if (child.tagName === "img") {
        const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
        const path = boardImagePath(String(child.properties.src ?? ""), origin);
        const alt = String(child.properties.alt ?? "").trim();
        if (path) {
          child.properties.src = path;
          child.properties.className = ["md-img"];
          child.properties.loading = "lazy";
          if (!alt) child.properties.alt = "image";
        } else {
          children[i] = {
            type: "element",
            tagName: "span",
            properties: {
              className: ["md-img-blocked"],
              title: "Only images uploaded to this board are shown",
            },
            children: [{ type: "text", value: `[image: ${alt || "untitled"}]` }],
          };
        }
        continue;
      }
      walk(child);
    }
  };
  return (tree: Root) => walk(tree);
}

const processorFor = (dir: TextDirection, alerts: boolean) =>
  unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath) // $inline$ and $$display$$ → code.language-math (drawn by MathJax on the client)
    .use(remarkBreaks) // a new line is a line break: what people expect in notes (spec 01 §3.2)
    .use(remarkRehype) // raw HTML in the source is dropped (M3 allows a safe subset)
    .use(rehypeSanitize, defaultSchema) // GitHub's allowlist: no scripts, styles or unsafe URLs
    .use(rehypeImages)
    .use(rehypeBoardLayout, { dir, alerts })
    .use(rehypeStringify);
const processors = new Map<string, ReturnType<typeof processorFor>>();

/** `alerts: false` renders GitHub alerts as plain quotes (used in notes) */
export function markdownToHtml(
  source: string,
  dir: TextDirection = "auto",
  { alerts = true }: { alerts?: boolean } = {},
): string {
  const key = `${dir}:${alerts}`;
  let p = processors.get(key);
  if (!p) {
    p = processorFor(dir, alerts);
    processors.set(key, p);
  }
  return String(p.processSync(source.slice(0, MAX_MARKDOWN_SOURCE)));
}

// signals of Markdown, each with a weight; one strong signal is enough
const SIGNALS: [RegExp, number][] = [
  [/^#{1,6}\s+\S/m, 1], // heading
  [/^\s*[-*+]\s+\[[ xX]\]\s+/m, 1], // task list
  [/^```/m, 1], // code fence
  [/^\|.+\|\s*$\n^\|?\s*:?-{3,}/m, 1], // table header + separator
  [/^>\s+\S/m, 0.6], // quote
  [/^\s*(?:[-*+]|\d+[.)])\s+\S.*\n\s*(?:[-*+]|\d+[.)])\s+\S/m, 0.6], // a list of 2+ items
  [/\*\*[^*\n]+\*\*|__[^_\n]+__/, 0.5], // bold
  [/\[[^\]\n]+\]\([^)\s]+\)/, 0.6], // link
  [/`[^`\n]+`/, 0.4], // inline code
  [/~~[^~\n]+~~/, 0.5], // strikethrough
];

/** 0..1: how much `text` looks like Markdown (spec 01 §2.2 auto-detect). Suggest at ≥ 0.6. */
export function markdownScore(text: string): number {
  let score = 0;
  for (const [re, weight] of SIGNALS) if (re.test(text)) score += weight;
  return Math.min(1, score);
}

export const looksLikeMarkdown = (text: string) => markdownScore(text) >= 0.6;

/** GFM task markers outside fenced code, in document order (what renders as checkboxes) */
const TASK = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\](?=[ \t]|$)/;
const FENCE = /^(?:[ \t]*>)*[ \t]{0,3}(`{3,}|~{3,})/;

export type ParsedTask = {
  index: number;
  done: boolean;
  text: string;
  lineIndex: number;
};

function scanTaskLines(source: string): {
  lines: string[];
  tasks: (ParsedTask & { prefix: string; mark: string; suffix: string })[];
} {
  const lines = source.split("\n");
  const tasks: (ParsedTask & { prefix: string; mark: string; suffix: string })[] = [];
  let fence: string | null = null;
  let index = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const hasCr = raw.endsWith("\r");
    const line = hasCr ? raw.slice(0, -1) : raw;
    const f = line.match(FENCE);
    if (f?.[1]) {
      if (fence === null) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = line.match(TASK);
    if (!m) continue;
    const prefix = m[1] ?? "";
    const mark = m[2] ?? " ";
    const text = line.slice(prefix.length + 3).trim();
    tasks.push({
      index: index++,
      done: mark.toLowerCase() === "x",
      text,
      lineIndex: i,
      prefix,
      mark,
      suffix: hasCr ? "\r" : "",
    });
  }
  return { lines, tasks };
}

/** Single source of truth for extracting GFM tasks across Docs, Preview, and /tasks. */
export function extractTasks(source: string): ParsedTask[] {
  return scanTaskLines(source).tasks.map(({ index, done, text, lineIndex }) => ({
    index,
    done,
    text,
    lineIndex,
  }));
}

/** Flip the `index`-th task checkbox of `source` ([ ] ↔ [x]); null if there is no such task. */
export function toggleTask(source: string, index: number): string | null {
  const res = toggleTaskSafe(source, index);
  return res.ok ? res.next : null;
}

/**
 * Flip the `index`-th task checkbox with optional `expectedText` check so stale /tasks views
 * return "conflict" instead of silently toggling a shifted task.
 */
export function toggleTaskSafe(
  source: string,
  index: number,
  expectedText?: string,
): { ok: true; next: string; done: boolean } | { ok: false; reason: "not_found" | "conflict" } {
  const { lines, tasks } = scanTaskLines(source);
  const task = tasks[index];
  if (!task) return { ok: false, reason: "not_found" };
  if (expectedText !== undefined && task.text !== expectedText.trim()) {
    return { ok: false, reason: "conflict" };
  }
  const orig = lines[task.lineIndex] ?? "";
  const body = task.suffix ? orig.slice(0, -1) : orig;
  const nextMark = task.mark === " " ? "x" : " ";
  lines[task.lineIndex] =
    `${task.prefix}[${nextMark}]${body.slice(task.prefix.length + 3)}${task.suffix}`;
  return { ok: true, next: lines.join("\n"), done: nextMark === "x" };
}
