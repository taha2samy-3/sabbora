// Pure Doc enrichment helpers: GFM footnotes (`[^1]: text`) and foldable callout markers (`[!NOTE]-`).

export type FootnoteDef = { id: string; text: string };

const FENCE_RE = /^(```|~~~)/;
const FOOTNOTE_DEF_RE = /^\[\^([a-zA-Z0-9_-]+)\]:\s+(.*)$/;
const FOLD_CALLOUT_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([+-])?(?:\s+(.*))?$/i;

export function extractFootnotes(md: string): FootnoteDef[] {
  const lines = md.split(/\r?\n/);
  const out: FootnoteDef[] = [];
  let inFence = false;
  for (const line of lines) {
    if (FENCE_RE.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = FOOTNOTE_DEF_RE.exec(line.trim());
    if (m?.[1] && m[2]) {
      out.push({ id: m[1], text: m[2].trim() });
    }
  }
  return out;
}

export function stripFoldableCalloutMarkers(md: string): string {
  const lines = md.split(/\r?\n/);
  let inFence = false;
  return lines
    .map((line) => {
      if (FENCE_RE.test(line.trim())) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      const m = FOLD_CALLOUT_RE.exec(line);
      if (!m?.[2]) return line;
      const tail = m[3] ? ` ${m[3]}` : "";
      return `> [!${(m[1] ?? "NOTE").toUpperCase()}]${tail}`;
    })
    .join("\n");
}
