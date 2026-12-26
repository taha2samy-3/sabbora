import { toggleTaskSafe } from "@sabbora/rich-blocks/markdown";
import { describe, expect, it } from "vitest";
import {
  appendDocTask,
  extractDocTasks,
  formatTaskDisplayText,
  parseTaskMeta,
  taskAssignedToUser,
} from "./doc-tasks.ts";

describe("extractDocTasks", () => {
  it("matches toggleTaskSafe on blockquotes, numbered parens, CRLF, and nested fences", () => {
    const md = [
      "# Plan",
      "> - [ ] Quoted task",
      "1) [ ] Numbered task",
      "````md",
      "```",
      "- [ ] Still inside 4-backtick fence",
      "```",
      "````",
      "- [ ] ",
      "- [x] Real task @alice due:2026-12-30 #p1",
    ].join("\r\n");

    const tasks = extractDocTasks(md);
    expect(tasks.map((t) => ({ index: t.index, done: t.done, text: t.text }))).toEqual([
      { index: 0, done: false, text: "Quoted task" },
      { index: 1, done: false, text: "Numbered task" },
      { index: 2, done: false, text: "" },
      { index: 3, done: true, text: "Real task @alice due:2026-12-30 #p1" },
    ]);

    // Toggling index 3 matches the real task even after a quoted task and an empty checkbox.
    const toggled = toggleTaskSafe(md, 3, "Real task @alice due:2026-12-30 #p1");
    expect(toggled.ok).toBe(true);
    if (toggled.ok) {
      expect(toggled.done).toBe(false);
      expect(toggled.next).toContain("- [ ] Real task @alice due:2026-12-30 #p1\r\n".trimEnd());
    }

    // Stale expectedText returns conflict instead of flipping the wrong checkbox.
    expect(toggleTaskSafe(md, 1, "Quoted task")).toEqual({ ok: false, reason: "conflict" });
    expect(toggleTaskSafe(md, 99)).toEqual({ ok: false, reason: "not_found" });
  });

  it("parses inline @assignee, structured mention links, due date, and priority cleanly", () => {
    expect(parseTaskMeta("Fix login for user@example.com @alice @bob due:2026-12-30 #p1")).toEqual({
      assignees: ["alice", "bob"],
      assigneeIds: [],
      dueDate: "2026-12-30",
      priority: 1,
    });
    const structured = "Review PR [@Alice Admin](/u/usr_0123456789abcdefghij) due:2027-01-05 ⏫";
    expect(parseTaskMeta(structured)).toEqual({
      assignees: ["Alice Admin"],
      assigneeIds: ["usr_0123456789abcdefghij"],
      dueDate: "2027-01-05",
      priority: 2,
    });
    expect(formatTaskDisplayText(structured)).toBe("Review PR @Alice Admin due:2027-01-05 ⏫");
    expect(
      taskAssignedToUser(
        ["Someone Renamed"],
        { id: "usr_0123456789abcdefghij", name: "Alice Admin", email: "a@corp.local" },
        ["usr_0123456789abcdefghij"],
      ),
    ).toBe(true);
    expect(taskAssignedToUser(["alice"], { name: "Alice Admin", email: "a@corp.local" })).toBe(
      true,
    );
    expect(taskAssignedToUser(["bob"], { name: "Alice Admin", email: "a@corp.local" })).toBe(false);
  });

  it("appends new tasks under ## Action Items when present", () => {
    const md = "# Daily\n\n## Action Items\n- [ ] Existing\n\n## Notes\nKeep me\n";
    expect(appendDocTask(md, "Ship PR")).toBe(
      "# Daily\n\n## Action Items\n- [ ] Existing\n- [ ] Ship PR\n\n## Notes\nKeep me\n",
    );
    expect(appendDocTask("# Plain doc\n", "Write tests")).toBe(
      "# Plain doc\n\n- [ ] Write tests\n",
    );
  });
});
