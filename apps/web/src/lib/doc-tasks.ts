// Pure GFM task extraction across Markdown Docs (skips fenced code blocks).
export type DocTask = {
  index: number;
  done: boolean;
  text: string;
};

const FENCE_RE = /^(```|~~~)/;
const TASK_RE = /^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(.*)$/;

export function extractDocTasks(md: string): DocTask[] {
  const lines = md.split(/\r?\n/);
  const tasks: DocTask[] = [];
  let inFence = false;
  let idx = 0;

  for (const line of lines) {
    if (FENCE_RE.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = TASK_RE.exec(line);
    if (!m) continue;
    tasks.push({
      index: idx++,
      done: (m[1] ?? "").toLowerCase() === "x",
      text: (m[2] ?? "").trim(),
    });
  }
  return tasks;
}
