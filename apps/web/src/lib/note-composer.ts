// Pure Note Composer helper: extract an H2 section out of a Markdown Doc into a standalone Doc.
// Skips fenced code blocks so "# comment" inside code never splits a section prematurely.

export type ExtractedSection = {
  title: string;
  sectionMd: string;
  remainingMd: (newDocId: string) => string;
};

const FENCE_RE = /^(```|~~~)/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;

export function extractHeadingSection(md: string, headingText: string): ExtractedSection | null {
  const lines = md.split(/\r?\n/);
  const target = headingText.trim().toLowerCase();
  let inFence = false;
  let start = -1;
  let startLevel = 0;
  let matchedTitle = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (FENCE_RE.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = HEADING_RE.exec(line);
    if (!m) continue;
    const level = (m[1] ?? "").length;
    const text = (m[2] ?? "").trim();
    if (start === -1) {
      if (text.toLowerCase() === target) {
        start = i;
        startLevel = level;
        matchedTitle = text;
      }
    } else if (level <= startLevel) {
      const bodyLines = lines.slice(start + 1, i);
      const sectionMd = `# ${matchedTitle}\n\n${bodyLines.join("\n").trim()}\n`;
      return {
        title: matchedTitle,
        sectionMd,
        remainingMd: (newDocId: string) =>
          [...lines.slice(0, start + 1), "", `![[doc:${newDocId}]]`, "", ...lines.slice(i)].join(
            "\n",
          ),
      };
    }
  }

  if (start === -1) return null;
  const bodyLines = lines.slice(start + 1);
  const sectionMd = `# ${matchedTitle}\n\n${bodyLines.join("\n").trim()}\n`;
  return {
    title: matchedTitle,
    sectionMd,
    remainingMd: (newDocId: string) =>
      [...lines.slice(0, start + 1), "", `![[doc:${newDocId}]]`, ""].join("\n"),
  };
}
