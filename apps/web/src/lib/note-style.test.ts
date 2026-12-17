import { expect, test } from "vitest";
import { effectiveLegend, legendSchema, noteColorHex, parseLabels } from "./note-style.ts";
import { createNoteSchema, updateNoteSchema } from "./notes.ts";

test("labels: trimmed, spaces collapsed, case-insensitive duplicates and empties dropped", () => {
  expect(parseLabels(" Bug ,bug,  needs   review ,, عاجل\nBUG")).toEqual([
    "Bug",
    "needs review",
    "عاجل",
  ]);
  expect(parseLabels("x".repeat(100))[0]?.length).toBe(32);
});

test("note schema: dir, color and labels are checked; at most 10 labels", () => {
  const ok = createNoteSchema.parse({ body: "hi", color: "red", dir: "rtl", labels: ["a", "A"] });
  expect([ok.color, ok.dir, ok.labels]).toEqual(["red", "rtl", ["a"]]);
  const d = createNoteSchema.parse({ body: "hi" });
  expect([d.color, d.dir, d.labels]).toEqual([null, "auto", []]);
  expect(createNoteSchema.safeParse({ body: "", color: "pink" }).success).toBe(false);
  expect(createNoteSchema.safeParse({ body: "", dir: "up" }).success).toBe(false);
  const many = Array.from({ length: 11 }, (_, i) => `l${i}`);
  expect(createNoteSchema.safeParse({ body: "", labels: many }).success).toBe(false);
  expect(updateNoteSchema.safeParse({ color: null }).success).toBe(true);
  expect(updateNoteSchema.safeParse({}).success).toBe(false);
});

test("legend: only palette colors, trimmed, empty meanings removed", () => {
  expect(legendSchema.parse({ red: "  Blocker ", green: "", blue: "x".repeat(60) })).toEqual({
    red: "Blocker",
    blue: "x".repeat(40),
  });
  expect(legendSchema.safeParse({ pink: "no" }).success).toBe(false);
  expect(noteColorHex(null)).toBe("#6965db");
  expect(noteColorHex("red")).toBe("#e03131");
});

test("legend: default levels, renamed per board", () => {
  const l = effectiveLegend({ red: "Blocker" });
  expect([l.red, l.yellow, l.green, l.blue]).toEqual(["Blocker", "Warning", "Done", "Info"]);
});
