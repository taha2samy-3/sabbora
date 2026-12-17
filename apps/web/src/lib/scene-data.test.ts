import { describe, expect, it } from "vitest";
import { isValidFileId, pickAppState, referencedFileIds, saveSceneSchema } from "./scene-data.ts";

describe("saveSceneSchema", () => {
  it("accepts a normal payload and keeps unknown element fields", () => {
    const r = saveSceneSchema.parse({
      baseVersion: 3,
      elements: [{ id: "a", type: "rectangle", x: 1 }],
      appState: {},
    });
    expect(r.elements[0]).toMatchObject({ id: "a", type: "rectangle", x: 1 });
  });
  it("rejects bad versions and malformed elements", () => {
    expect(() => saveSceneSchema.parse({ baseVersion: 0, elements: [] })).toThrow();
    expect(() => saveSceneSchema.parse({ baseVersion: 1, elements: [{ type: "x" }] })).toThrow();
  });
});

describe("pickAppState", () => {
  it("keeps only board-level settings", () => {
    expect(
      pickAppState({
        viewBackgroundColor: "#fff",
        theme: "dark",
        zoom: { value: 2 },
        gridSize: 20,
      }),
    ).toEqual({
      viewBackgroundColor: "#fff",
      gridSize: 20,
    });
  });
});

describe("file ids", () => {
  it("rejects path traversal", () => {
    expect(isValidFileId("3f9a1b2c4d5e6f70")).toBe(true);
    for (const bad of ["../x", "a/b", "", "short"]) expect(isValidFileId(bad)).toBe(false);
  });
  it("lists files of live image elements only", () => {
    expect(
      referencedFileIds([
        { type: "image", fileId: "f1" },
        { type: "image", fileId: "f2", isDeleted: true },
        { type: "rectangle" },
        { type: "image", fileId: "f1" },
      ]),
    ).toEqual(["f1"]);
  });
});
