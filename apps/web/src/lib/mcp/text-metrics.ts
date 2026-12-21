// Accurate server-side text and Markdown measurement (Arabic/RTL + Latin + code + tables).
// Replaces the naive `length * fontSize * 0.6` guess so the AI knows when text is cramped,
// wrapped, or overflowing, and gets concrete width/height recommendations before drawing.
// Pure and unit tested.

export type FontKind = "hand" | "normal" | "code";

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_DIACRITIC_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;
const WIDE_LATIN_RE = /[MW@%&QG#]/;
const NARROW_LATIN_RE = /[ijlI1|!.,;:'`()[\]{}]/;
const MEDIUM_NARROW_RE = /[frt -]/;
const CJK_RE = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;

/** Relative advance width of a single Unicode character in em units. */
export function charAdvance(ch: string, font: FontKind = "hand"): number {
  if (ch === "\t") return 2.2;
  if (ARABIC_DIACRITIC_RE.test(ch)) return 0; // combining mark
  if (font === "code") {
    if (CJK_RE.test(ch)) return 1.15;
    if (ARABIC_RE.test(ch)) return 0.68;
    return 0.6;
  }
  const fontScale = font === "hand" ? 1.06 : 0.96;
  if (CJK_RE.test(ch)) return 1.05 * fontScale;
  if (ARABIC_RE.test(ch)) {
    // Marhey (hand) is slightly wider than IBM Plex Sans Arabic (normal)
    return font === "hand" ? 0.64 : 0.56;
  }
  if (ch === " ") return 0.28 * fontScale;
  if (WIDE_LATIN_RE.test(ch)) return 0.84 * fontScale;
  if (NARROW_LATIN_RE.test(ch)) return 0.27 * fontScale;
  if (MEDIUM_NARROW_RE.test(ch)) return 0.36 * fontScale;
  if (/[A-Z]/.test(ch)) return 0.64 * fontScale;
  if (/[0-9]/.test(ch)) return 0.55 * fontScale;
  return 0.52 * fontScale;
}

export function hasArabic(text: string): boolean {
  return ARABIC_RE.test(text);
}

/** Measure single-line advance width in px (no wrapping). */
export function measureLineWidth(line: string, fontSize: number, font: FontKind = "hand"): number {
  let em = 0;
  for (const ch of line) em += charAdvance(ch, font);
  return Math.ceil(em * fontSize);
}

/** Wrap a string to `maxWidth` px (word-boundary wrap, breaking very long tokens by char). */
export function wrapTextLines(
  text: string,
  fontSize: number,
  maxWidth: number,
  font: FontKind = "hand",
): string[] {
  const safeMax = Math.max(fontSize, maxWidth);
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) {
      out.push("");
      continue;
    }
    const words = para.split(/(\s+)/).filter((w) => w.length > 0);
    let line = "";
    let lineW = 0;
    for (const token of words) {
      const tokW = measureLineWidth(token, fontSize, font);
      if (line && lineW + tokW > safeMax) {
        if (/^\s+$/.test(token)) continue;
        out.push(line.trimEnd());
        line = "";
        lineW = 0;
      }
      if (!line && tokW > safeMax && !/^\s+$/.test(token)) {
        // break ultra-long token
        let chunk = "";
        let chunkW = 0;
        for (const ch of token) {
          const cw = charAdvance(ch, font) * fontSize;
          if (chunk && chunkW + cw > safeMax) {
            out.push(chunk);
            chunk = ch;
            chunkW = cw;
          } else {
            chunk += ch;
            chunkW += cw;
          }
        }
        line = chunk;
        lineW = chunkW;
      } else {
        line += token;
        lineW += tokW;
      }
    }
    if (line.trimEnd()) out.push(line.trimEnd());
  }
  return out.length ? out : [""];
}

/** Natural unwrapped width & height of text, honoring line breaks and font choice. */
export function measureTextMetrics(
  text: string,
  fontSize = 20,
  font: FontKind = "hand",
  lineHeight = 1.25,
): { width: number; height: number; lines: number; arabic: boolean } {
  const lines = text.split("\n");
  const arabic = hasArabic(text);
  const effLineHeight = arabic ? Math.max(lineHeight, 1.42) : lineHeight;
  const width = Math.max(
    Math.ceil(fontSize * 0.6),
    ...lines.map((l) => measureLineWidth(l, fontSize, font)),
  );
  const height = Math.ceil(lines.length * fontSize * effLineHeight);
  return { width, height, lines: lines.length, arabic };
}

export type TextFitReport = {
  natural_width: number;
  natural_height: number;
  wrapped_lines: number;
  required_height: number;
  cramped: boolean;
  overflow: boolean;
  aspect_ratio: number;
  recommended_width: number;
  recommended_height: number;
  arabic: boolean;
  reason?: string;
};

/** Analyze whether a label/text fits comfortably inside `boxWidth × boxHeight`. */
export function analyzeTextFit(
  text: string,
  boxWidth: number,
  boxHeight: number,
  opts: {
    fontSize?: number;
    font?: FontKind;
    padX?: number;
    padY?: number;
    isLabel?: boolean;
  } = {},
): TextFitReport {
  const fontSize = opts.fontSize ?? 20;
  const font = opts.font ?? "hand";
  const padX = opts.padX ?? (opts.isLabel ? 24 : 0);
  const padY = opts.padY ?? (opts.isLabel ? 16 : 0);
  const availW = Math.max(fontSize * 2, boxWidth - padX);
  const nat = measureTextMetrics(text, fontSize, font);
  const wrapped = wrapTextLines(text, fontSize, availW, font);
  const lineH = fontSize * (nat.arabic ? 1.42 : 1.25);
  const reqH = Math.ceil(wrapped.length * lineH + padY);
  const overflow = reqH > boxHeight + 4 || (wrapped.length === 1 && nat.width > availW + 6);
  const cramped =
    (opts.isLabel && wrapped.length > Math.max(nat.lines + 1, 3)) ||
    (boxWidth < Math.min(nat.width + padX, 260) && wrapped.length > nat.lines);
  const aspectRatio = Number((boxWidth / Math.max(1, boxHeight)).toFixed(2));
  const targetW = Math.min(720, Math.max(boxWidth, Math.ceil(Math.min(nat.width, 520) + padX + 8)));
  const targetWrapped = wrapTextLines(text, fontSize, Math.max(fontSize * 2, targetW - padX), font);
  const targetH = Math.max(boxHeight, Math.ceil(targetWrapped.length * lineH + padY));

  let reason: string | undefined;
  if (overflow) {
    reason = `${nat.arabic ? "Arabic " : ""}text needs ${Math.round(targetW)}×${Math.round(targetH)}px (currently ${Math.round(boxWidth)}×${Math.round(boxHeight)}px, wraps to ${wrapped.length} lines)`;
  } else if (cramped) {
    reason = `text feels cramped (${wrapped.length} wrapped lines in ${Math.round(boxWidth)}px); consider widening to ~${Math.round(targetW)}px`;
  }
  return {
    natural_width: nat.width,
    natural_height: nat.height,
    wrapped_lines: wrapped.length,
    required_height: reqH,
    cramped,
    overflow,
    aspect_ratio: aspectRatio,
    recommended_width: Math.round(targetW),
    recommended_height: Math.round(targetH),
    arabic: nat.arabic,
    ...(reason ? { reason } : {}),
  };
}

export type MarkdownLayoutAnalysis = {
  width: number;
  height: number;
  aspect_ratio: number;
  max_table_width: number;
  max_code_width: number;
  cramped: boolean;
  recommended_width: number;
  recommended_height: number;
  wrapped_paragraphs: number;
  tables: number;
  diagrams: number;
  arabic: boolean;
  reason?: string;
};

/**
 * Richer Markdown layout estimator accounting for headings, nested lists, GitHub alerts,
 * code blocks, tables with per-column wrapping, Arabic line heights, images, and diagrams.
 */
export function analyzeMarkdownLayout(
  source: string,
  width: number,
  fontSize = 20,
  look: "hand-drawn" | "clean" = "hand-drawn",
): MarkdownLayoutAnalysis {
  const font: FontKind = look === "clean" ? "normal" : "hand";
  const arabic = hasArabic(source);
  const bodyLineH = fontSize * (arabic ? 1.58 : 1.44);
  let h = 0;
  let fence: string | null = null;
  let fenceLines: string[] = [];
  let tableRows: string[][] = [];
  let maxTableW = 0;
  let maxCodeW = 0;
  let wrappedParagraphs = 0;
  let tables = 0;
  let diagrams = 0;

  const flushTable = () => {
    if (!tableRows.length) return;
    tables++;
    const colCount = Math.max(...tableRows.map((r) => r.length));
    const colNat = Array.from({ length: colCount }, (_, c) =>
      Math.max(
        48,
        ...tableRows.map((r) => measureLineWidth(r[c] ?? "", fontSize * 0.92, font) + 22),
      ),
    );
    const totalNat = colNat.reduce((a, b) => a + b, 0);
    maxTableW = Math.max(maxTableW, totalNat);
    const scale = totalNat > width ? width / totalNat : 1;
    for (const row of tableRows) {
      let maxCellLines = 1;
      for (let c = 0; c < colCount; c++) {
        const cellW = Math.max(32, (colNat[c] ?? 60) * scale - 18);
        const lines = wrapTextLines(row[c] ?? "", fontSize * 0.92, cellW, font);
        maxCellLines = Math.max(maxCellLines, lines.length);
      }
      h += maxCellLines * fontSize * 1.38 + fontSize * 0.45;
    }
    h += fontSize * 0.55;
    tableRows = [];
  };

  for (const raw of source.split("\n")) {
    const l = raw.trimEnd();
    const f = l.match(/^\s*(`{3,}|~{3,})\s*([\w-]*)/);
    if (f) {
      flushTable();
      if (fence === null) {
        fence = (f[2] ?? "").toLowerCase();
        fenceLines = [];
      } else {
        if (
          ["mermaid", "plantuml", "puml", "d2", "dot", "graphviz", "c4plantuml", "erd"].includes(
            fence,
          )
        ) {
          diagrams++;
          const n = Math.max(1, fenceLines.length);
          const isSequence = fenceLines.some((x) => /sequenceDiagram|->/.test(x));
          h += Math.min(1000, Math.max(isSequence ? 320 : 280, n * (isSequence ? 50 : 42)));
          maxCodeW = Math.max(maxCodeW, 640);
        } else if (fence === "math") {
          h += Math.max(fontSize * 2.8, fenceLines.length * fontSize * 1.8);
        } else {
          const codeMax = Math.max(
            0,
            ...fenceLines.map((x) => measureLineWidth(x, fontSize * 0.85, "code") + 32),
          );
          maxCodeW = Math.max(maxCodeW, codeMax);
          let codeH = fontSize * 1.1;
          for (const cl of fenceLines) {
            codeH +=
              wrapTextLines(cl, fontSize * 0.85, Math.max(120, width - 32), "code").length *
              fontSize *
              1.28;
          }
          h += codeH + fontSize * 0.55;
        }
        fence = null;
        fenceLines = [];
      }
      continue;
    }
    if (fence !== null) {
      fenceLines.push(raw);
      continue;
    }
    if (/^\s*\|/.test(l)) {
      if (/^\s*\|?\s*:?-{3,}/.test(l)) continue; // separator row
      const cells = l
        .replace(/^\s*\|/, "")
        .replace(/\|\s*$/, "")
        .split("|")
        .map((c) => c.trim());
      tableRows.push(cells);
      continue;
    }
    flushTable();

    if (!l.trim()) {
      h += fontSize * 0.5;
    } else if (/^#{1,2}\s/.test(l)) {
      const txt = l.replace(/^#+\s+/, "");
      const mult = l.startsWith("# ") ? 1.75 : 1.4;
      const lines = wrapTextLines(txt, fontSize * mult, width, font);
      h += lines.length * fontSize * mult * 1.28 + fontSize * 0.65;
    } else if (/^#{3,6}\s/.test(l)) {
      const txt = l.replace(/^#+\s+/, "");
      const mult = l.startsWith("### ") ? 1.2 : 1.05;
      const lines = wrapTextLines(txt, fontSize * mult, width, font);
      h += lines.length * fontSize * mult * 1.28 + fontSize * 0.45;
    } else if (/^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(l)) {
      h += fontSize * 2.1; // alert title + top/bottom padding
    } else if (/!\[[^\]]*\]\([^)]+\)/.test(l)) {
      h += Math.min(420, Math.max(180, width * 0.58));
    } else if (/^\s*([-*+]|\d+\.)\s/.test(l)) {
      const indent = (l.match(/^\s*/)?.[0].length ?? 0) * 8;
      const body = l.replace(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, "");
      const lines = wrapTextLines(body, fontSize, Math.max(100, width - 32 - indent), font);
      if (lines.length > 2) wrappedParagraphs++;
      h += lines.length * bodyLineH + fontSize * 0.16;
    } else {
      const lines = wrapTextLines(
        l.replace(/^\s*>\s?/, ""),
        fontSize,
        Math.max(120, width - 16),
        font,
      );
      if (lines.length > 3) wrappedParagraphs++;
      h += lines.length * bodyLineH + fontSize * 0.3;
    }
  }
  flushTable();
  if (fence !== null) {
    h += fenceLines.length * fontSize * 1.3 + fontSize;
  }

  const height = Math.round(Math.max(80, Math.min(4500, h + fontSize * 0.6)));
  const aspectRatio = Number((width / Math.max(1, height)).toFixed(2));
  const wantedForContent = Math.max(
    width,
    maxTableW ? Math.ceil(maxTableW + 24) : 0,
    maxCodeW ? Math.ceil(Math.min(maxCodeW + 16, 1100)) : 0,
    diagrams > 0 ? 720 : 0,
  );
  const tallStrip = height > width * 2.3 && width < 720;
  const recommendedWidth = Math.round(
    Math.min(
      1200,
      Math.max(
        280,
        tallStrip
          ? Math.max(wantedForContent, Math.min(900, Math.ceil(Math.sqrt(width * height * 1.1))))
          : wantedForContent,
      ),
    ),
  );
  const cramped =
    (maxTableW > width * 1.12 && width < 960) ||
    (maxCodeW > width * 1.15 && width < 900) ||
    tallStrip;
  const recommendedHeight =
    recommendedWidth !== width
      ? analyzeMarkdownLayout(source, recommendedWidth, fontSize, look).height
      : height;

  const reasons: string[] = [];
  if (maxTableW > width * 1.12 && width < 960)
    reasons.push(`table needs ~${Math.round(maxTableW)}px (block is ${width}px)`);
  if (maxCodeW > width * 1.15 && width < 900)
    reasons.push(`code/diagram wants ~${Math.round(maxCodeW)}px (block is ${width}px)`);
  if (tallStrip)
    reasons.push(
      `block looks tall & narrow (${width}×${height}px); widening to ~${recommendedWidth}px opens it up`,
    );

  return {
    width,
    height,
    aspect_ratio: aspectRatio,
    max_table_width: Math.round(maxTableW),
    max_code_width: Math.round(maxCodeW),
    cramped,
    recommended_width: recommendedWidth,
    recommended_height: recommendedHeight,
    wrapped_paragraphs: wrappedParagraphs,
    tables,
    diagrams,
    arabic,
    ...(reasons.length ? { reason: reasons.join("; ") } : {}),
  };
}

/** Pick the best comfortable width for a Markdown block automatically. */
export function smartMarkdownWidth(
  source: string,
  fontSize = 20,
  look: "hand-drawn" | "clean" = "hand-drawn",
): number {
  const probe = analyzeMarkdownLayout(source, 560, fontSize, look);
  if (probe.diagrams > 0) return Math.min(1000, Math.max(720, probe.recommended_width));
  if (probe.tables > 0) return Math.min(1100, Math.max(560, probe.recommended_width));
  if (probe.cramped) return probe.recommended_width;
  const longest = Math.max(
    1,
    ...source
      .split("\n")
      .map((l) => measureLineWidth(l, fontSize, look === "clean" ? "normal" : "hand")),
  );
  if (longest < 320 && probe.height < 220) return Math.max(260, Math.min(440, longest + 48));
  return 560;
}

/** Compare several candidate widths so the AI can pick the cleanest layout before drawing. */
export function compareMarkdownWidths(
  source: string,
  widths: number[] = [360, 560, 720, 960],
  fontSize = 20,
  look: "hand-drawn" | "clean" = "hand-drawn",
) {
  const rows = widths
    .map((w) => Math.max(200, Math.min(1600, Math.round(w))))
    .sort((a, b) => a - b)
    .map((w) => analyzeMarkdownLayout(source, w, fontSize, look));
  const best = smartMarkdownWidth(source, fontSize, look);
  return { recommended_width: best, options: rows };
}
