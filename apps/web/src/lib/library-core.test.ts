import { describe, expect, it } from "vitest";
import {
  addItems,
  anchorOf,
  cloneItemForBoard,
  freeSpot,
  itemBox,
  itemFromElements,
  type LibraryItem,
  mergeLibrarySave,
  parseCatalog,
  parseLibraryFile,
  searchCatalog,
  searchItems,
} from "./library-core.ts";

const rect = (id: string, x = 0, y = 0, extra: Record<string, unknown> = {}) => ({
  id,
  type: "rectangle",
  x,
  y,
  width: 100,
  height: 50,
  ...extra,
});
const item = (id: string, els: Record<string, unknown>[], name?: string): LibraryItem => ({
  id,
  status: "unpublished",
  created: 1,
  elements: els as LibraryItem["elements"],
  ...(name ? { name } : {}),
});

describe("parseLibraryFile", () => {
  it("reads version 2 files", () => {
    const items = parseLibraryFile({
      type: "excalidrawlib",
      version: 2,
      libraryItems: [
        { id: "a", status: "published", name: "Box", created: 5, elements: [rect("r")] },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "a", status: "published", name: "Box", created: 5 });
  });
  it("reads version 1 files and names items from the catalog", () => {
    const items = parseLibraryFile(
      { type: "excalidrawlib", version: 1, library: [[rect("r1")], [rect("r2")]] },
      ["One", "Two"],
    );
    expect(items.map((i) => i.name)).toEqual(["One", "Two"]);
  });
  it("drops images, unknown types and script links", () => {
    const [it0] = parseLibraryFile({
      type: "excalidrawlib",
      libraryItems: [
        {
          elements: [
            { id: "i", type: "image", x: 0, y: 0, fileId: "f" },
            { id: "e", type: "embeddable", x: 0, y: 0 },
            rect("r", 0, 0, { link: "javascript:alert(1)" }),
            rect("ok", 0, 0, { link: "https://example.com" }),
          ],
        },
      ],
    });
    expect(it0?.elements.map((e) => e.id)).toEqual(["r", "ok"]);
    expect(it0?.elements[0]?.link).toBeNull();
    expect(it0?.elements[1]?.link).toBe("https://example.com");
  });
  it("rejects other files", () => {
    expect(() => parseLibraryFile({ type: "excalidraw", elements: [] })).toThrow();
    expect(() => parseLibraryFile("nope")).toThrow();
  });
});

describe("addItems / mergeLibrarySave", () => {
  it("skips duplicates by drawing and renames clashing ids", () => {
    const a = item("a", [rect("r")]);
    const { items, added } = addItems(
      [a],
      [item("a", [rect("r")]), item("a", [rect("s", 0, 0, { width: 9 })])],
    );
    expect(added).toHaveLength(1);
    expect(added[0]?.id).not.toBe("a");
    expect(items).toHaveLength(2);
  });
  it("a stale editor save keeps items added on the server and applies its deletions", () => {
    const server = [item("ai", [rect("x")]), item("a", [rect("r")]), item("b", [rect("s")])];
    const local = [item("a", [rect("r")], "renamed")];
    const merged = mergeLibrarySave(server, ["a", "b"], local);
    expect(merged.map((i) => i.id)).toEqual(["a", "ai"]);
    expect(merged[0]?.name).toBe("renamed");
  });
});

describe("search", () => {
  const items = [
    item("1", [rect("r", 0, 0, { type: "text", text: "Load balancer" })]),
    item("2", [rect("r")], "Database"),
  ];
  it("finds items by name, text and source", () => {
    const src = new Map([["2", "AWS Architecture"]]);
    expect(searchItems(items, "balancer", src).map((i) => i.id)).toEqual(["1"]);
    expect(searchItems(items, "aws data", src).map((i) => i.id)).toEqual(["2"]);
  });
  it("ranks catalog hits by name, then item names, then description", () => {
    const cat = parseCatalog([
      { id: "x", name: "Icons", description: "has aws inside", source: "a/x.excalidrawlib" },
      { id: "y", name: "AWS Architecture", source: "a/y.excalidrawlib" },
      { id: "z", name: "Cloud", itemNames: ["aws lambda"], source: "a/z.excalidrawlib" },
      { id: "bad", name: "evil", source: "../../etc/passwd" },
    ]);
    expect(cat.map((e) => e.id)).toEqual(["x", "y", "z"]);
    expect(searchCatalog(cat, "aws").map((e) => e.id)).toEqual(["y", "z", "x"]);
  });
});

describe("board copies", () => {
  it("clones with new ids, remapped bindings and groups, at the given spot", () => {
    const lib = item("i", [
      rect("box", 10, 10, {
        groupIds: ["g"],
        boundElements: [
          { id: "t", type: "text" },
          { id: "arr", type: "arrow" },
        ],
      }),
      {
        id: "t",
        type: "text",
        x: 20,
        y: 20,
        width: 10,
        height: 10,
        text: "Hi",
        containerId: "box",
        groupIds: ["g"],
      },
      {
        id: "arr",
        type: "arrow",
        x: 110,
        y: 30,
        width: 50,
        height: 0,
        points: [
          [0, 0],
          [50, 0],
        ],
        startBinding: { elementId: "box" },
        endBinding: { elementId: "gone" },
      },
    ]);
    const out = cloneItemForBoard(lib, 500, 300);
    const [box, text, arrow] = out;
    expect(new Set(out.map((e) => e.id)).size).toBe(3);
    expect(out.some((e) => ["box", "t", "arr"].includes(e.id))).toBe(false);
    expect(text?.containerId).toBe(box?.id);
    expect(box?.boundElements).toEqual([
      { id: text?.id, type: "text" },
      { id: arrow?.id, type: "arrow" },
    ]);
    expect(arrow?.startBinding).toMatchObject({ elementId: box?.id });
    expect(arrow?.endBinding).toBeNull();
    expect(box?.groupIds).toEqual(text?.groupIds);
    expect(box?.groupIds).not.toEqual(["g"]);
    expect(itemBox({ ...lib, elements: out })).toMatchObject({ x: 500, y: 300 });
  });
  it("scales an item and picks its biggest shape as the anchor", () => {
    const lib = item("i", [
      rect("big", 0, 0, { width: 200, height: 100 }),
      rect("small", 10, 10, { width: 20, height: 20 }),
      { id: "t", type: "text", x: 0, y: 0, width: 500, height: 500, fontSize: 20 },
    ]);
    const out = cloneItemForBoard(lib, 0, 0, 0.5);
    expect(out[0]).toMatchObject({ width: 100, height: 50 });
    expect(out[2]).toMatchObject({ fontSize: 10 });
    expect(anchorOf(out)?.id).toBe(out[0]?.id);
  });
  it("counts rotated shapes by the area they really cover", () => {
    const tilted = item("t", [rect("e", 0, 0, { width: 200, height: 40, angle: Math.PI / 2 })]);
    const b = itemBox(tilted);
    expect(Math.round(b.width)).toBe(40);
    expect(Math.round(b.height)).toBe(200);
    const line = item("l", [
      {
        id: "l",
        type: "line",
        x: 0,
        y: 0,
        width: 200,
        height: 0,
        angle: Math.PI / 2,
        points: [
          [0, 0],
          [200, 0],
        ],
      },
    ]);
    const lb = itemBox(line);
    expect(Math.round(lb.width)).toBe(0);
    expect(Math.round(lb.height)).toBe(200);
  });
  it("makes an item from board elements starting at 0,0", () => {
    const it0 = itemFromElements(
      [rect("a", 300, 200) as never, rect("b", 450, 260) as never],
      "Pair",
    );
    expect(itemBox(it0)).toEqual({ x: 0, y: 0, width: 250, height: 110 });
    expect(it0.name).toBe("Pair");
    expect(() => itemFromElements([{ id: "i", type: "image", x: 0, y: 0 } as never])).toThrow();
  });
});

describe("freeSpot", () => {
  it("keeps the spot when it is free and walks out of a crowded one", () => {
    expect(freeSpot([], 0, 0, 100, 100)).toEqual({ x: 0, y: 0 });
    const busy = [{ x: -50, y: -50, width: 200, height: 200 }];
    const p = freeSpot(busy, 0, 0, 100, 100);
    const overlaps =
      p.x < 150 + 24 && p.x + 100 + 24 > -50 && p.y < 150 + 24 && p.y + 100 + 24 > -50;
    expect(overlaps).toBe(false);
    // deleted elements don't count
    expect(freeSpot([{ ...busy[0], isDeleted: true } as never], 0, 0, 100, 100)).toEqual({
      x: 0,
      y: 0,
    });
  });
});
