// Pure GFM task extraction & inline metadata parser (single source of truth via @sabbora/rich-blocks/markdown).
import { extractTasks } from "@sabbora/rich-blocks/markdown";

export type TaskPriority = 1 | 2 | 3 | null;

export type DocTask = {
  index: number;
  done: boolean;
  text: string;
  assignees: string[];
  assigneeIds: string[];
  dueDate: string | null;
  priority: TaskPriority;
};

// Structured Markdown mention links produced by the @ / @@ people picker: `[@Alice Admin](/u/usr_...)`
const MENTION_LINK_RE = /\[@([^\]]+)\]\(\/u\/(usr_[0-9a-z]{20})\)/g;
const ASSIGNEE_RE = /(?:^|[\s,(])@([a-zA-Z0-9._-]{2,32})(?=$|[\s.,;:!?)]|$)/g;
const DUE_RE = /(?:due:|📅\s*)(\d{4}-\d{2}-\d{2})\b/i;
const PRIO_RE = /(?:^|[\s,])#p([123])\b|(🔺|⏫|🔽)/i;

export function parseTaskMeta(text: string): {
  assignees: string[];
  assigneeIds: string[];
  dueDate: string | null;
  priority: TaskPriority;
} {
  const assignees = new Set<string>();
  const assigneeIds = new Set<string>();

  // Extract structured `[@Name](/u/usr_...)` mentions first, then scan the remaining text for plain `@handle`.
  const withoutLinks = text.replace(MENTION_LINK_RE, (_full, label: string, id: string) => {
    const clean = label.trim();
    if (clean) assignees.add(clean);
    if (id) assigneeIds.add(id);
    return " ";
  });

  for (const m of withoutLinks.matchAll(ASSIGNEE_RE)) {
    const raw = (m[1] ?? "").toLowerCase();
    if (raw) assignees.add(raw);
  }
  const dueMatch = DUE_RE.exec(withoutLinks);
  const dueDate = dueMatch?.[1] ?? null;

  let priority: TaskPriority = null;
  const prioMatch = PRIO_RE.exec(withoutLinks);
  if (prioMatch?.[1]) {
    priority = Number(prioMatch[1]) as 1 | 2 | 3;
  } else if (prioMatch?.[2] === "🔺") {
    priority = 1;
  } else if (prioMatch?.[2] === "⏫") {
    priority = 2;
  } else if (prioMatch?.[2] === "🔽") {
    priority = 3;
  }
  return { assignees: [...assignees], assigneeIds: [...assigneeIds], dueDate, priority };
}

/** Human-readable task text: simplifies `[@Name](/u/usr_...)` links to `@Name` for display. */
export function formatTaskDisplayText(text: string): string {
  return text.replace(MENTION_LINK_RE, (_full, label: string) => `@${label.trim()}`);
}

export function extractDocTasks(md: string): DocTask[] {
  return extractTasks(md).map((t) => ({
    index: t.index,
    done: t.done,
    text: t.text,
    ...parseTaskMeta(t.text),
  }));
}

/** Check whether a task is assigned to the user (exact user ID match first, then plain @handle). */
export function taskAssignedToUser(
  assignees: readonly string[],
  user: { id?: string | null; name?: string | null; email?: string | null },
  assigneeIds: readonly string[] = [],
): boolean {
  if (user.id && assigneeIds.includes(user.id)) return true;
  if (!assignees.length) return false;
  const handles = new Set<string>();
  if (user.name) {
    const lower = user.name.trim().toLowerCase();
    if (lower) {
      handles.add(lower);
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
