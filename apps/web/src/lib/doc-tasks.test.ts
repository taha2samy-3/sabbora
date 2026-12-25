import { describe, expect, it } from "vitest";
import { extractDocTasks } from "./doc-tasks.ts";

describe("extractDocTasks", () => {
  it("extracts open and completed tasks while ignoring fenced code blocks", () => {
    const md = [
      "# Plan",
      "- [ ] Wire up alerts",
      "- [x] Ship PR",
      "```md",
      "- [ ] Ignore code fence",
      "```",
      "  * [ ] Check latency",
    ].join("\n");
    expect(extractDocTasks(md)).toEqual([
      { index: 0, done: false, text: "Wire up alerts" },
      { index: 1, done: true, text: "Ship PR" },
      { index: 2, done: false, text: "Check latency" },
    ]);
  });
});
