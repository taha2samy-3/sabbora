// [[board]] and @person completion in the Markdown editor (P2.6, ADR 0032). The editor only knows
// how to spot a trigger and insert a plain Markdown link; the app says what the targets are.

export type LinkTargetKind = "board" | "person";
export type LinkSuggestion = { label: string; detail?: string; href: string };
export type LinkCompleter = (kind: LinkTargetKind, query: string) => Promise<LinkSuggestion[]>;

/**
 * The trigger right before the caret: "[[que" (a board) or "@que"/"@@que" at a word start (a person).
 * `from` is where the trigger starts in `before`, so the whole trigger gets replaced.
 */
export function linkTrigger(
  before: string,
): { kind: LinkTargetKind; query: string; from: number } | null {
  const board = /\[\[([^[\]\n]{0,60})$/.exec(before);
  if (board) return { kind: "board", query: board[1] ?? "", from: board.index };
  const person = /(^|[\s(])@{1,2}([\p{L}\p{N}._-]{0,40})$/u.exec(before);
  if (person) {
    const lead = person[1] ?? "";
    return { kind: "person", query: person[2] ?? "", from: person.index + lead.length };
  }
  return null;
}

/** the Markdown a chosen suggestion becomes */
export function linkMarkdown(kind: LinkTargetKind, s: LinkSuggestion): string {
  const label = (kind === "person" ? `@${s.label}` : s.label)
    .replace(/[\\[\]]/g, (c) => `\\${c}`)
    .replace(/\s+/g, " ")
    .trim();
  return `[${label || "link"}](${s.href})`;
}
