import { describe, expect, it } from "vitest";
import { extractBoardLinks, extractSearchDocs } from "./search-index.ts";
import { isWithinTokenScope, splitFolderPath } from "./workspace-path.ts";

describe("workspace & search helpers", () => {
  it("normalizes nested folder paths and enforces token scope limits", () => {
    expect(splitFolderPath("/Projects/2026//Backend/")).toEqual(["Projects", "2026", "Backend"]);
    expect(splitFolderPath("a\\b\\c")).toEqual(["a", "b", "c"]);
    expect(splitFolderPath("  / ./ ")).toEqual([]);
    expect(
      isWithinTokenScope(
        { allowedCollectionIds: ["col_a"] },
        { spaceId: "spc_1", folderChainIds: ["col_child", "col_a"] },
      ),
    ).toBe(true);
    expect(
      isWithinTokenScope(
        { allowedCollectionIds: ["col_a"] },
        { spaceId: "spc_1", folderChainIds: ["col_other"] },
      ),
    ).toBe(false);
  });

  it("extracts searchable docs from title, text, and markdown", () => {
    const docs = extractSearchDocs("خطة المشروع", [
      { id: "t1", type: "text", text: "Auth flow" },
      { id: "t2", type: "text", text: "deleted", isDeleted: true },
      {
        id: "m1",
        type: "image",
        customData: { kind: "rich-block", source: "## ملاحظات التصميم\nAPI Gateway" },
      },
    ]);
    expect(docs).toHaveLength(3);
    expect(docs.map((d) => d.sourceKind)).toEqual(["title", "text", "markdown"]);
  });

  it("extracts cross-board links from element links, markdown, and notes", () => {
    const target = "scn_0123456789abcdefghij";
    const links = extractBoardLinks(
      "scn_aaaaaaaaaaaaaaaaaaaa",
      [
        { id: "r1", link: `/s/${target}?el=box1` },
        {
          id: "m1",
          customData: { kind: "rich-block", source: `See [Arch](/s/${target})` },
        },
        { id: "self", link: "/s/scn_aaaaaaaaaaaaaaaaaaaa" },
      ],
      [{ id: "n1", body: `Ref [Target](/s/${target})` }],
    );
    expect(links).toHaveLength(3);
    expect(links.some((l) => l.toElementId === "box1" && l.kind === "element")).toBe(true);
    expect(links.some((l) => l.kind === "note")).toBe(true);
  });
});
