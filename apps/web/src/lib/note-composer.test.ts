import { describe, expect, it } from "vitest";
import { extractHeadingSection } from "./note-composer.ts";

describe("extractHeadingSection", () => {
  it("extracts an H2 section while skipping headings inside code fences", () => {
    const md = [
      "# Main Doc",
      "## Architecture",
      "Intro line",
      "```bash",
      "## Not a heading",
      "echo hi",
      "```",
      "## Operations",
      "Runbook steps",
    ].join("\n");
    const res = extractHeadingSection(md, "Architecture");
    expect(res).not.toBeNull();
    expect(res?.title).toBe("Architecture");
    expect(res?.sectionMd).toContain("echo hi");
    expect(res?.sectionMd).not.toContain("Runbook steps");
    const replaced = res?.remainingMd("scn_12345678901234567890") ?? "";
    expect(replaced).toContain("![[doc:scn_12345678901234567890]]");
    expect(replaced).toContain("## Operations");
    expect(replaced).not.toContain("Intro line");
  });
});
