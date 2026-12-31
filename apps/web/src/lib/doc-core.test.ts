import { describe, expect, it } from "vitest";
import {
  countWords,
  extractHeadings,
  extractInlineTags,
  extractTransclusions,
  normalizeSearchText,
  parseFrontmatter,
  patchDocSection,
  renameInlineTag,
  serializeFrontmatter,
} from "./doc-core.ts";

describe("doc-core", () => {
  it("normalizes Arabic tashkeel, hamza, ya, ta-marbuta, and Latin accents", () => {
    expect(normalizeSearchText("المِعمَارِيَّةُ لإدارة الهَوِيَّةِ")).toBe("المعماريه لاداره الهويه");
    expect(normalizeSearchText("Café Résumé")).toBe("cafe resume");
    expect(normalizeSearchText("أحمد وإبراهيم وآدم")).toBe("احمد وابراهيم وادم");
  });

  it("extracts headings while ignoring code fences and deduplicates slugs", () => {
    const md = [
      "# Introduction",
      "```bash",
      "# comment inside code",
      "```",
      "## PKCE Flow",
      "## شرح الـ BFF",
      "## PKCE Flow",
    ].join("\n");
    expect(extractHeadings(md)).toEqual([
      { level: 1, text: "Introduction", slug: "introduction" },
      { level: 2, text: "PKCE Flow", slug: "pkce-flow" },
      { level: 2, text: "شرح الـ BFF", slug: "شرح-الـ-bff" },
      { level: 2, text: "PKCE Flow", slug: "pkce-flow-1" },
    ]);
  });

  it("extracts Obsidian-style board and doc transclusions", () => {
    const md = [
      "![[board:scn_abc1234567]]",
      "![[board:scn_abc1234567#frame=AuthFlow]]",
      "![[board:scn_abc1234567#el=box_1]]",
      "![[doc:scn_def9876543#PKCE]]",
      "![[doc:scn_def9876543#^b1]]",
    ].join("\n");
    expect(extractTransclusions(md)).toEqual([
      {
        raw: "![[board:scn_abc1234567]]",
        targetKind: "board",
        targetId: "scn_abc1234567",
        fragment: null,
        fragmentKind: null,
      },
      {
        raw: "![[board:scn_abc1234567#frame=AuthFlow]]",
        targetKind: "board",
        targetId: "scn_abc1234567",
        fragment: "AuthFlow",
        fragmentKind: "frame",
      },
      {
        raw: "![[board:scn_abc1234567#el=box_1]]",
        targetKind: "board",
        targetId: "scn_abc1234567",
        fragment: "box_1",
        fragmentKind: "element",
      },
      {
        raw: "![[doc:scn_def9876543#PKCE]]",
        targetKind: "doc",
        targetId: "scn_def9876543",
        fragment: "PKCE",
        fragmentKind: "heading",
      },
      {
        raw: "![[doc:scn_def9876543#^b1]]",
        targetKind: "doc",
        targetId: "scn_def9876543",
        fragment: "b1",
        fragmentKind: "block",
      },
    ]);
  });

  it("extracts nested tags and skips hex colors and headings", () => {
    const md =
      "# Title #ignored\nUse #keycloak/bff and #envoy color #fff or #1e1e1e.\n```md\n#skip\n```";
    expect(extractInlineTags(md)).toEqual(["keycloak/bff", "envoy"]);
  });

  it("parses and serializes YAML frontmatter properties", () => {
    const raw = `---\nstatus: accepted\ntags: [keycloak, envoy]\nowner: taha\n---\n# Hello\nBody`;
    const parsed = parseFrontmatter(raw);
    expect(parsed.properties).toEqual({
      status: "accepted",
      tags: ["keycloak", "envoy"],
      owner: "taha",
    });
    expect(parsed.body).toBe("# Hello\nBody");
    expect(serializeFrontmatter(parsed.properties, parsed.body)).toBe(raw);
  });

  it("surgically patches a section by heading without touching sibling sections", () => {
    const md = "# Doc\n\n## Alpha\nold alpha\n\n## Beta\nkeep beta\n";
    expect(patchDocSection(md, "Alpha", "new alpha content")).toBe(
      "# Doc\n\n## Alpha\n\nnew alpha content\n\n## Beta\nkeep beta\n",
    );
    expect(patchDocSection(md, "Missing", "x")).toBeNull();
  });
});

describe("renameInlineTag", () => {
  it("renames the tag and its nested children, never code, headings or longer tags", () => {
    const md = [
      "# Title #api",
      "Uses #API and #api/v2, not #apix.",
      "```",
      "#api in code",
      "```",
      "(#api)",
    ].join("\n");
    expect(renameInlineTag(md, "api", "backend")).toBe(
      [
        "# Title #api",
        "Uses #backend and #backend/v2, not #apix.",
        "```",
        "#api in code",
        "```",
        "(#backend)",
      ].join("\n"),
    );
  });
});

describe("countWords", () => {
  it("counts English and Arabic words, ignoring markup", () => {
    expect(countWords("# Title\n\nHello **world**, it's - fine.").words).toBe(5);
    expect(countWords("مرحبًا بالعالم، هذا اختبار").words).toBe(4);
    expect(countWords("- [ ] buy milk\n> quote here").words).toBe(4);
  });

  it("skips frontmatter, comments and link targets but keeps link text", () => {
    const md =
      "---\ntags: [a, b]\n---\nSee [the docs](https://example.com/x) and [[Other Note|alias]] or [[Plain]] <!-- hidden words -->";
    // See · the · docs · and · alias · or · Plain
    expect(countWords(md).words).toBe(7);
  });

  it("counts characters without line breaks and handles empty input", () => {
    expect(countWords("ab\ncd")).toEqual({ words: 2, characters: 4 });
    expect(countWords("")).toEqual({ words: 0, characters: 0 });
  });
});
