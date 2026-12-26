// Pure GFM task extraction & inline metadata parser (single source of truth via @sabbora/rich-blocks/markdown).
import { extractTasks } from "@sabbora/rich-blocks/markdown";

export type TaskPriority = 1 | 2 | 3 | null;

export type DocTask = {
  index: number;
  done: boolean;
  text: string;
  assignees: string[];
  dueDate: string | null;
  priority: TaskPriority;
};

const ASSIGNEE_RE = /(?:^|[\s,(])@([a-zA-Z0-9._-]{2,32})(?=$|[\s.,;:!?)]|$)/g;
const DUE_RE = /(?:due:|📅\s*)(\d{4}-\d{2}-\d{2})\b/i;
const PRIO_RE = /(?:^|[\s,])#p([123])\b|(🔺|⏫|🔽)/i;

export function parseTaskMeta(text: string): {
  assignees: string[];
  dueDate: string | null;
  priority: TaskPriority;
} {
  const assignees = new Set<string>();
  for (const m of text.matchAll(ASSIGNEE_RE)) {
    const raw = (m[1] ?? "").toLowerCase();
    if (raw) assignees.add(raw);
  }
  const dueMatch = DUE_RE.exec(text);
  const dueDate = dueMatch?.[1] ?? null;

  let priority: TaskPriority = null;
  const prioMatch = PRIO_RE.exec(text);
  if (prioMatch?.[1]) {
    priority = Number(prioMatch[1]) as 1 | 2 | 3;
  } else if (prioMatch?.[2] === "🔺") {
    priority = 1;
  } else if (prioMatch?.[2] === "⏫") {
    priority = 2;
  } else if (prioMatch?.[2] === "🔽") {
    priority = 3;
  }
  return { assignees: [...assignees], dueDate, priority };
}

export function extractDocTasks(md: string): DocTask[] {
  return extractTasks(md).map((t) => ({
    index: t.index,
    done: t.done,
    text: t.text,
    ...parseTaskMeta(t.text),
  }));
}

/** Check whether a task mentions the current user by name, first word, or email prefix. */
export function taskAssignedToUser(
  assignees: readonly string[],
  user: { name?: string | null; email?: string | null },
): boolean {
  if (!assignees.length) return false;
  const handles = new Set<string>();
  if (user.name) {
    const lower = user.name.trim().toLowerCase();
    if (lower) {
      handles.add(lower.replace(/\s+/g, "."));
      handles.add(lower.replace(/\s+/g, "-"));
      handles.add(lower.replace(/\s+/g, ""));
      const first = lower.split(/\s+/)[0];
      if (first && first.length >= 2) handles.add(first);
    }
  }
  if (user.email) {
    const local = user.email.split("@")[0]?.trim().toLowerCase();
    if (local && local.length >= 2) handles.add(local);
  }
  return assignees.some((a) => handles.has(a.toLowerCase()));
}

/** Append a new GFM task under `## Action Items` when present, or at the end of the doc. */
export function appendDocTask(md: string, taskText: string): string {
  const clean = taskText.trim().replace(/\r?\n/g, " ");
  if (!clean) return md;
  const line = `- [ ] ${clean}`;
  const headingRe = /^##\s+Action Items\s*$/im;
  const m = headingRe.exec(md);
  if (!m) {
    const sep = md.trim().length === 0 ? "" : md.endsWith("\n") ? "\n" : "\n\n";
    return `${md}${sep}${line}\n`;
  }
  const afterHeading = m.index + m[0].length;
  const rest = md.slice(afterHeading);
  const nextHeading = /\n##\s+/.exec(rest);
  if (!nextHeading) {
    const sep = rest.endsWith("\n") ? "" : "\n";
    return `${md}${sep}${line}\n`;
  }
  const insertAt = afterHeading + nextHeading.index;
  const before = md.slice(0, insertAt).replace(/[ \t]+$/, "");
  const sep = before.endsWith("\n") ? "" : "\n";
  return `${before}${sep}${line}\n${md.slice(insertAt)}`;
}
