// Pure helpers for Sabbora Docs, Properties, Transclusions, Headings, Tags & Arabic search (ADR 0045).
// Zero DB or DOM dependencies so they run identically in tests, API routes, MCP, and React.

export type DocTransclusion = {
  raw: string;
  targetKind: "board" | "doc";
  targetId: string;
  /** optional `#frame=Name`, `#Heading`, or `#^blockId` fragment */
  fragment: string | null;
  fragmentKind: "frame" | "heading" | "block" | "element" | null;
};

export type DocHeading = {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  slug: string;
};

export type DocProperties = Record<string, string | number | boolean | string[]>;

/**
 * Normalize Arabic & Latin text for diacritics/hamza-insensitive search (Obsidian-style):
 * strips Arabic tashkeel/harakat & tatweel, folds أ/إ/آ/ٱ → ا, ة → ه, ى → ي, and strips Latin accents.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Latin combining accents
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // Arabic tashkeel + dagger alef + tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase();
}

/** URL-safe heading slug supporting both Arabic and English letters/digits. */
export function slugifyHeading(text: string): string {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "section";
}

/** Strip fenced code blocks so parsers ignore code samples. */
function withoutCodeFences(md: string): string {
  return md.replace(/^(```|~~~)[\s\S]*?^\1[ \t]*$/gm, (m) => "\n".repeat(m.split("\n").length - 1));
}

/** Extract ATX headings (H1–H6) with deduplicated slugs for ToC navigation. */
export function extractHeadings(md: string): DocHeading[] {
  const stripped = withoutCodeFences(md);
  const seen = new Map<string, number>();
  const out: DocHeading[] = [];
  for (const m of stripped.matchAll(/^(#{1,6})\s+(.+?)\s*#*\s*$/gm)) {
    const level = (m[1] as string).length as DocHeading["level"];
    const text = (m[2] as string).trim();
    if (!text) continue;
    const base = slugifyHeading(text);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ level, text, slug: n === 0 ? base : `${base}-${n}` });
  }
  return out;
}

/**
 * Extract Obsidian-style transclusions:
 *   ![[board:scn_xxx]]
 *   ![[board:scn_xxx#frame=AuthFlow]]
 *   ![[board:scn_xxx#el=abc123]]
 *   ![[doc:scn_xxx#PKCE]]
 *   ![[doc:scn_xxx#^block1]]
 */
const TRANSCLUSION_RE = /!\[\[(board|doc):([A-Za-z0-9_-]{4,64})(?:#([^\]]+))?\]\]/g;

export function extractTransclusions(md: string): DocTransclusion[] {
  const stripped = withoutCodeFences(md);
  const out: DocTransclusion[] = [];
  for (const m of stripped.matchAll(TRANSCLUSION_RE)) {
    const raw = m[0];
    const targetKind = m[1] as "board" | "doc";
    const targetId = m[2] as string;
    const fragRaw = m[3]?.trim() || null;
    let fragment: string | null = null;
    let fragmentKind: DocTransclusion["fragmentKind"] = null;
    if (fragRaw) {
      if (fragRaw.startsWith("frame=")) {
        fragment = fragRaw.slice(6).trim() || null;
        fragmentKind = "frame";
      } else if (fragRaw.startsWith("el=")) {
        fragment = fragRaw.slice(3).trim() || null;
        fragmentKind = "element";
      } else if (fragRaw.startsWith("^")) {
        fragment = fragRaw.slice(1).trim() || null;
        fragmentKind = "block";
      } else {
        fragment = fragRaw;
        fragmentKind = "heading";
      }
    }
    out.push({ raw, targetKind, targetId, fragment, fragmentKind });
  }
  return out;
}

/** Extract nested inline tags like `#keycloak/bff` (ignores code fences, headings, and hex colors). */
export function extractInlineTags(md: string): string[] {
  const stripped = withoutCodeFences(md).replace(/^#{1,6}\s+.+$/gm, "");
  const tags = new Set<string>();
  for (const m of stripped.matchAll(/(?:^|[\s,(])#([\p{L}][\p{L}\p{N}_/-]{1,48})/gu)) {
    const tag = (m[1] as string).replace(/\/+$/, "").toLowerCase();
    if (/^[0-9a-f]{3}([0-9a-f]{3})?$/.test(tag)) continue; // skip CSS hex colors like #fff / #1e1e1e
    tags.add(tag);
  }
  return [...tags];
}

/**
 * Rename an inline tag in Markdown (`#from` and nested `#from/child` → `#to…`), outside code
 * fences and headings, case-insensitively. Returns the text unchanged when nothing matched.
 */
export function renameInlineTag(md: string, from: string, to: string): string {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[\\s,(])#${esc}(?=$|[\\s,.;:!?)\\]/])`, "giu");
  const lines = md.split("\n");
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f?.[1]) {
      if (fence === null) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null || /^#{1,6}\s/.test(line)) continue;
    lines[i] = line.replace(re, (_m, pre: string) => `${pre}#${to}`);
  }
  return lines.join("\n");
}

/**
 * Lightweight YAML frontmatter parser (lossless subset for Obsidian Properties):
 * supports string, number, boolean, inline arrays `[a, b]`, and multiline `- item` arrays.
 */
export function parseFrontmatter(raw: string): { properties: DocProperties; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!m) return { properties: {}, body: raw };
  const yaml = m[1] as string;
  const body = raw.slice(m[0].length);
  const properties: DocProperties = {};
  const lines = yaml.split(/\r?\n/);

  const parseScalar = (val: string): string | number | boolean => {
    const v = val.trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      return v.slice(1, -1);
    }
    if (v === "true") return true;
    if (v === "false") return false;
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  };

  let currentArrayKey: string | null = null;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const itemMatch = /^\s+-\s+(.*)$/.exec(line);
    if (itemMatch && currentArrayKey) {
      const arr = (properties[currentArrayKey] as string[] | undefined) ?? [];
      arr.push(String(parseScalar(itemMatch[1] as string)));
      properties[currentArrayKey] = arr;
      continue;
    }
    currentArrayKey = null;
    const kv = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1] as string;
    const rest = (kv[2] as string).trim();
    if (!rest) {
      currentArrayKey = key;
      properties[key] = [];
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      const inner = rest.slice(1, -1).trim();
      properties[key] = inner ? inner.split(",").map((s) => String(parseScalar(s))) : [];
    } else {
      properties[key] = parseScalar(rest);
    }
  }
  return { properties, body };
}

/** Serialize DocProperties back to clean YAML frontmatter + Markdown body. */
export function serializeFrontmatter(properties: DocProperties, body: string): string {
  const keys = Object.keys(properties).filter(
    (k) => properties[k] !== undefined && properties[k] !== "",
  );
  if (!keys.length) return body;
  const lines = ["---"];
  for (const key of keys) {
    const val = properties[key];
    if (Array.isArray(val)) {
      const items = val.map((v) => String(v).trim()).filter(Boolean);
      if (!items.length) continue;
      lines.push(`${key}: [${items.join(", ")}]`);
    } else {
      lines.push(`${key}: ${String(val)}`);
    }
  }
  if (lines.length === 1) return body;
  lines.push("---", "");
  return `${lines.join("\n")}${body}`;
}

/**
 * Surgically replace the content under a matching heading (used by MCP `update_doc` section patch).
 * Returns null if the heading is not found.
 */
export function patchDocSection(
  md: string,
  headingText: string,
  newContent: string,
): string | null {
  const targetSlug = slugifyHeading(headingText);
  const lines = md.split("\n");
  let startLine = -1;
  let startLevel = 0;
  let inFence = false;
  let endLine = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (/^(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const lvl = (h[1] as string).length;
    const text = (h[2] as string).trim();
    if (startLine === -1) {
      if (slugifyHeading(text) === targetSlug) {
        startLine = i;
        startLevel = lvl;
      }
    } else if (lvl <= startLevel) {
      endLine = i;
      break;
    }
  }
  if (startLine === -1) return null;
  const before = lines.slice(0, startLine + 1);
  const after = lines.slice(endLine);
  const body = newContent.replace(/^\n+|\n+$/g, "");
  return [...before, "", body, "", ...after].join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Obsidian-style word & character count for a Markdown body (Arabic-aware).
 * Frontmatter, HTML comments, link targets and Markdown markup are not counted;
 * code is counted like prose. Characters exclude line breaks.
 */
export function countWords(md: string): { words: number; characters: number } {
  const body = md
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const prose = body
    .replace(/!?\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_m, target, alias) =>
      String(alias ?? target ?? ""),
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#>*_~`=|[\]-]+/g, " ");
  const words = prose.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’]*/gu)?.length ?? 0;
  const characters = [...body.replace(/\r?\n/g, "")].length;
  return { words, characters };
}
