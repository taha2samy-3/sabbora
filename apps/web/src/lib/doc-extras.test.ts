import { describe, expect, it } from "vitest";
import { extractFootnotes, stripFoldableCalloutMarkers } from "./doc-extras.ts";

describe("doc-extras", () => {
  it("extracts footnote definitions while skipping code fences", () => {
    const md = [
      "Fact[^1].",
      "```md",
      "[^fake]: ignore me",
      "```",
      "[^1]: RFC 7636 explains PKCE.",
    ].join("\n");
    expect(extractFootnotes(md)).toEqual([{ id: "1", text: "RFC 7636 explains PKCE." }]);
  });

  it("normalizes Obsidian foldable callout markers cleanly", () => {
    expect(stripFoldableCalloutMarkers("> [!NOTE]- Details")).toBe("> [!NOTE] Details");
    expect(stripFoldableCalloutMarkers("> [!TIP]+ Quick win")).toBe("> [!TIP] Quick win");
  });
});
