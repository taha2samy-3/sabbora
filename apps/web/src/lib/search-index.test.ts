import { describe, expect, it } from "vitest";
import {
  extractBoardLinks,
  extractSearchDocs,
  paginateAccessible,
  rankHits,
  type SearchHit,
} from "./search-index.ts";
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

  it("paginates past >200 inaccessible hits to find accessible matches (ADR 0040)", async () => {
    const corpus = Array.from({ length: 450 }, (_, i) => ({
      id: i,
      ok: i === 250 || i === 410,
    }));
    const calls: (number | null)[] = [];
    const { items, truncated } = await paginateAccessible({
      pageSize: 200,
      maxScanned: 1_000,
      limit: 2,
      fetchPage: async (cursor: number | null, pageSize) => {
        calls.push(cursor);
        const start = cursor === null ? 0 : cursor + 1;
        return corpus.slice(start, start + pageSize);
      },
      cursorOf: (r) => r.id,
      filterAccessible: async (rows) => rows.filter((r) => r.ok),
    });
    expect(items.map((r) => r.id)).toEqual([250, 410]);
    expect(calls).toEqual([null, 199, 399]);
    expect(truncated).toBe(false);
  });

  it("reports truncated when maxScanned is reached before filling limit", async () => {
    const { items, truncated } = await paginateAccessible({
      pageSize: 50,
      maxScanned: 100,
      limit: 5,
      fetchPage: async (cursor: number | null, pageSize) => {
        const start = cursor === null ? 0 : cursor + 1;
        return Array.from({ length: pageSize }, (_, i) => start + i);
      },
      cursorOf: (r) => r,
      filterAccessible: async () => [],
    });
    expect(items).toEqual([]);
    expect(truncated).toBe(true);
  });
});

describe("rankHits", () => {
  const hit = (id: string): SearchHit => ({
    board_id: id,
    board_title: id,
    element_id: null,
    kind: "text",
    snippet: "",
    url: `/s/${id}`,
  });
  it("orders by score, keeping query order for ties", () => {
    const out = rankHits([
      { hit: hit("a"), score: 1 },
      { hit: hit("b"), score: 3 },
      { hit: hit("c"), score: 1 },
      { hit: hit("d"), score: 2 },
    ]);
    expect(out.map((h) => h.board_id)).toEqual(["b", "d", "a", "c"]);
  });
});
