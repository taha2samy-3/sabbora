import { describe, expect, it } from "vitest";
import { createNoteSchema, updateNoteSchema } from "./notes.ts";

describe("note validation", () => {
  it("accepts a body and element ids, de-duplicating links", () => {
    const r = createNoteSchema.parse({ body: "# hi", elementIds: ["abc", "abc", "X_y-1"] });
    expect(r.elementIds).toEqual(["abc", "X_y-1"]);
    expect(createNoteSchema.parse({ body: "" }).elementIds).toEqual([]);
  });

  it("refuses odd ids, huge bodies, too many links and empty updates", () => {
    expect(createNoteSchema.safeParse({ body: "x", elementIds: ["../etc"] }).success).toBe(false);
    expect(createNoteSchema.safeParse({ body: "x".repeat(100_001) }).success).toBe(false);
    expect(
      createNoteSchema.safeParse({
        body: "x",
        elementIds: Array.from({ length: 201 }, (_, i) => `e${i}`),
      }).success,
    ).toBe(false);
    expect(updateNoteSchema.safeParse({}).success).toBe(false);
    expect(updateNoteSchema.safeParse({ elementIds: [] }).success).toBe(true);
  });
});
