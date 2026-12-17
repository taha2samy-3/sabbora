import { describe, expect, it } from "vitest";
import { htmlToMarkdown, pasteOffer } from "./paste.ts";

describe("paste as Markdown", () => {
  it("turns a copied web table and code into GFM", async () => {
    const md = await htmlToMarkdown(
      '<h2>Plan</h2><table><thead><tr><th>Task</th><th>Who</th></tr></thead><tbody><tr><td>Ship</td><td>Ali</td></tr></tbody></table><pre><code class="language-ts">const a = 1;</code></pre><script>alert(1)</script>',
    );
    expect(md).toContain("## Plan");
    expect(md).toContain("| Task | Who |");
    expect(md).toContain("| Ship | Ali |");
    expect(md).toContain("```");
    expect(md).not.toContain("alert");
  });

  it("offers Markdown only for Markdown-like pastes", async () => {
    expect(await pasteOffer("# Title\n- one\n- two", "")).toBe("# Title\n- one\n- two");
    expect(await pasteOffer("just a sentence", "")).toBeNull();
    expect(await pasteOffer('{"type":"excalidraw/clipboard","elements":[]}', "")).toBeNull();
    expect(await pasteOffer("a\r\n- b\r\n- c\r\n# d", "")).not.toContain("\r");
  });
});
