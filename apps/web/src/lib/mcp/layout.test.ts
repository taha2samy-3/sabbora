import { describe, expect, it } from "vitest";
import { boundsOf, boxesOf, boxOf, estimateMarkdownHeight, findSpot, spaceOf } from "./layout.ts";

const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

describe("boxOf / boxesOf", () => {
  it("uses points for arrows", () => {
    expect(
      boxOf({
        type: "arrow",
        x: 10,
        y: 20,
        points: [
          [0, 0],
          [100, -40],
        ],
      }),
    ).toEqual({
      x: 10,
      y: -20,
      width: 100,
      height: 40,
    });
  });
  it("skips deleted elements and shape labels", () => {
    const els = [
      { type: "rectangle", x: 0, y: 0, width: 10, height: 10 },
      { type: "text", x: 2, y: 2, width: 5, height: 5, containerId: "r" },
      { type: "rectangle", x: 50, y: 0, width: 10, height: 10, isDeleted: true },
    ];
    expect(boxesOf(els)).toHaveLength(1);
  });
});

describe("findSpot", () => {
  it("an empty board starts at 0,0", () => {
    expect(findSpot([], 200, 100)).toEqual({ x: 0, y: 0 });
  });
  it("without a target: right of all content, top-aligned", () => {
    expect(findSpot([box(0, 0), box(0, 300, 400, 50)], 200, 100, { gap: 40 })).toEqual({
      x: 480,
      y: 0,
    });
  });
  it("beside a target on each side", () => {
    const t = box(500, 500);
    expect(findSpot([t], 80, 40, { near: t, side: "right", gap: 40 })).toEqual({ x: 640, y: 500 });
    expect(findSpot([t], 80, 40, { near: t, side: "left", gap: 40 })).toEqual({ x: 380, y: 500 });
    expect(findSpot([t], 80, 40, { near: t, side: "below", gap: 40 })).toEqual({ x: 500, y: 590 });
    expect(findSpot([t], 80, 40, { near: t, side: "above", gap: 40 })).toEqual({ x: 500, y: 420 });
  });
  it("slides past whatever is already there, never overlapping", () => {
    const t = box(0, 0);
    const inTheWay = box(140, 0, 100, 100);
    const spot = findSpot([t, inTheWay], 100, 50, { near: t, side: "right", gap: 40 });
    expect(spot).toEqual({ x: 140, y: 140 });
    const below = findSpot([t, box(0, 90, 100, 30)], 100, 50, { near: t, side: "below", gap: 40 });
    expect(below).toEqual({ x: 140, y: 90 });
  });
});

describe("spaceOf", () => {
  it("bounds and free corners", () => {
    expect(spaceOf([box(0, 0), box(200, 100)])).toEqual({
      empty: false,
      bounds: { x: 0, y: 0, width: 300, height: 150 },
      free: { right: { x: 380, y: 0 }, below: { x: 0, y: 230 } },
    });
    expect(spaceOf([]).empty).toBe(true);
    expect(boundsOf([])).toBeNull();
  });
});

describe("estimateMarkdownHeight", () => {
  it("grows with content and leaves room for diagrams", () => {
    const short = estimateMarkdownHeight("Hello", 560);
    const long = estimateMarkdownHeight("word ".repeat(400), 560);
    const diagram = estimateMarkdownHeight("```mermaid\ngraph TD\nA-->B\n```", 560);
    expect(short).toBeGreaterThanOrEqual(80);
    expect(long).toBeGreaterThan(short * 5);
    expect(diagram).toBeGreaterThanOrEqual(280);
  });
  it("a narrow block is taller than a wide one", () => {
    const text = "word ".repeat(200);
    expect(estimateMarkdownHeight(text, 300)).toBeGreaterThan(estimateMarkdownHeight(text, 900));
  });
});
