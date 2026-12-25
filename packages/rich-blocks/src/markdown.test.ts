import { describe, expect, it } from "vitest";
import { looksLikeMarkdown, markdownScore, markdownToHtml, toggleTask } from "./markdown.ts";

describe("markdownToHtml", () => {
  it("renders GFM: headings, bold, tables, task lists, strikethrough, autolinks", () => {
    const html = markdownToHtml(
      "# Title\n\n**bold** ~~old~~ https://example.com\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo",
    );
    expect(html).toContain('<h1 dir="auto">Title</h1>');
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<del>old</del>");
    expect(html).toContain('<a href="https://example.com">');
    expect(html).toContain("<table>");
    expect(html).toMatch(/<input[^>]*checked[^>]*disabled|<input[^>]*disabled[^>]*checked/);
    expect(html).toContain("data-task");
  });

  it("writes list markers as text, numbering from the list's start", () => {
    expect(markdownToHtml("- a\n- b")).toContain(
      '<span class="md-marker" aria-hidden="true">•</span>a',
    );
    const ol = markdownToHtml("3. x\n4. y");
    expect(ol).toContain(">3.</span>x");
    expect(ol).toContain(">4.</span>y");
  });

  it("text blocks get dir=auto, code stays ltr", () => {
    const html = markdownToHtml("مرحبا\n\n```js\nlet x\n```");
    expect(html).toContain('<p dir="auto">مرحبا</p>');
    expect(html).toContain('<pre dir="ltr"><code class="language-js" dir="ltr">');
  });

  it("direction can be forced; code stays left-to-right either way", () => {
    const html = markdownToHtml("Hello\n\n- item\n\n`x`\n\n```\ncode\n```", "rtl");
    expect(html).toContain('<p dir="rtl">Hello</p>');
    expect(html).toContain('<li dir="rtl">');
    expect(html).toContain('<code dir="ltr">x</code>');
    expect(html).toContain('<pre dir="ltr"><code dir="ltr">code');
    expect(markdownToHtml("مرحبا", "ltr")).toContain('<p dir="ltr">مرحبا</p>');
  });

  it("GitHub alerts become titled boxes; other quotes stay quotes", () => {
    const html = markdownToHtml(
      "> [!NOTE]\n> JWT يعني إيه\n\n> [!warning] careful\n\n> just a quote",
    );
    expect(html).toContain(
      '<div class="md-alert md-alert-note" dir="auto"><p class="md-alert-title" dir="auto">Note</p>',
    );
    expect(html).toContain("JWT يعني إيه");
    expect(html).not.toContain("[!NOTE]");
    expect(html).toContain('<p class="md-alert-title" dir="auto">Warning</p>');
    expect(html).toMatch(/careful/);
    expect(html).toContain("<blockquote");
    expect(html).toContain("just a quote");
  });

  it("Obsidian foldable callouts render as interactive <details>", () => {
    const html = markdownToHtml(
      "> [!NOTE]- Details\n> Hidden body\n\n> [!TIP]+ Open tip\n> Visible",
    );
    expect(html).toContain(
      '<details class="md-alert md-alert-note md-alert-foldable" dir="auto"><summary class="md-alert-title" dir="auto">Details</summary>',
    );
    expect(html).toContain("Hidden body");
    expect(html).toContain(
      '<details class="md-alert md-alert-tip md-alert-foldable" open dir="auto"><summary class="md-alert-title" dir="auto">Open tip</summary>',
    );
    expect(html).toContain("Visible");
  });

  it("drops raw HTML, scripts and unsafe links", () => {
    const html = markdownToHtml(
      '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) <b style="x">b</b>',
    );
    expect(html).not.toMatch(/<script|onerror|javascript:|<img|style=/i);
  });

  it("a new line is a line break", () => {
    expect(markdownToHtml("one\ntwo")).toContain("one<br>\ntwo");
  });
});

describe("markdown detection", () => {
  it("spots Markdown", () => {
    for (const t of [
      "# Plan",
      "- [ ] buy milk",
      "```\ncode\n```",
      "| a | b |\n|---|---|",
      "- one\n- two",
      "see [docs](https://x.y)",
      "**important** and `code`",
    ])
      expect(looksLikeMarkdown(t), t).toBe(true);
  });

  it("leaves ordinary notes alone", () => {
    for (const t of [
      "Meeting at 3pm",
      "سبورة للفريق كله",
      "price: $5 - $10",
      "C# and F#",
      "a*b*c",
      "- just one dash item",
    ])
      expect(looksLikeMarkdown(t), t).toBe(false);
    expect(markdownScore("")).toBe(0);
  });

  it("can render alerts as plain quotes (notes)", () => {
    const html = markdownToHtml("> [!TIP]\n> hello", "auto", { alerts: false });
    expect(html).not.toContain("md-alert");
    expect(html).not.toContain("[!TIP]");
    expect(html).toContain("<blockquote");
    expect(html).toContain("hello");
  });
});

describe("toggleTask", () => {
  it("flips the n-th task in document order", () => {
    const src = "- [ ] a\n- [x] b\n1. [ ] c";
    expect(toggleTask(src, 0)).toBe("- [x] a\n- [x] b\n1. [ ] c");
    expect(toggleTask(src, 1)).toBe("- [ ] a\n- [ ] b\n1. [ ] c");
    expect(toggleTask(src, 2)).toBe("- [ ] a\n- [x] b\n1. [x] c");
    expect(toggleTask(src, 3)).toBeNull();
  });
  it("skips fenced code and non-tasks, keeps nesting and quotes", () => {
    const src = "```\n- [ ] not a task\n```\n- [link](x)\n  - [X] nested\n> - [ ] quoted";
    expect(toggleTask(src, 0)).toBe(
      "```\n- [ ] not a task\n```\n- [link](x)\n  - [ ] nested\n> - [ ] quoted",
    );
    expect(toggleTask(src, 1)).toBe(
      "```\n- [ ] not a task\n```\n- [link](x)\n  - [X] nested\n> - [x] quoted",
    );
  });
  it("matches what the renderer shows as checkboxes", () => {
    const src = "- [ ] a\n```md\n- [ ] in code\n```\n* [x] b\n- [ ]c";
    const boxes = (markdownToHtml(src).match(/type="checkbox"/g) ?? []).length;
    expect(boxes).toBe(2);
    expect(toggleTask(src, 1)).toContain("* [ ] b");
    expect(toggleTask(src, 2)).toBeNull();
  });
});

describe("math", () => {
  it("$inline$, $$display$$ and ```math become code.language-math", () => {
    expect(markdownToHtml("Energy $E=mc^2$ here")).toContain(
      '<code class="language-math" dir="ltr">E=mc^2</code>',
    );
    expect(markdownToHtml("$$\n\\frac{1}{2}\n$$")).toMatch(
      /<pre dir="ltr"><code class="language-math" dir="ltr">\\frac\{1\}\{2\}/,
    );
    expect(markdownToHtml("```math\na^2\n```")).toContain('<code class="language-math"');
  });
  it("prices stay text (GitHub's no-space rule)", () => {
    const html = markdownToHtml("costs $5 and $10");
    expect(html).not.toContain("language-math");
    expect(html).toContain("costs $5 and $10");
  });
});

describe("images (ADR 0038)", () => {
  const FILE = "/api/scenes/scn_abc123/files/0123456789abcdef";
  it("keeps a board image, lazy and classed", () => {
    const html = markdownToHtml(`![plan](${FILE})`);
    expect(html).toContain(`src="${FILE}"`);
    expect(html).toContain('class="md-img"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('alt="plan"');
  });
  it("replaces an outside image with its alt text, so nothing is fetched", () => {
    const html = markdownToHtml("![cat](https://example.com/cat.png)");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("example.com");
    expect(html).toContain("[image: cat]");
    expect(html).toContain('class="md-img-blocked"');
  });
});
