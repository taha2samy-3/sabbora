import { describe, expect, it } from "vitest";
import {
  anchorPoint,
  connectionPoints,
  endpoint,
  moveEndpoint,
  nearestAnchor,
  nearestTarget,
  resolveTarget,
} from "./connectors.ts";

const box = { id: "a", type: "rectangle", x: 100, y: 100, width: 200, height: 100, angle: 0 };

describe("connection points", () => {
  it("are the middles of the four sides", () => {
    expect(connectionPoints(box).map(({ x, y }) => [x, y])).toEqual([
      [200, 100],
      [300, 150],
      [200, 200],
      [100, 150],
    ]);
  });

  it("follow rotation", () => {
    const p = anchorPoint({ ...box, angle: Math.PI / 2 }, [0.5, 0]);
    expect(p.x).toBeCloseTo(250);
    expect(p.y).toBeCloseTo(150);
  });

  it("gap pushes the tip outwards", () => {
    expect(anchorPoint(box, [0.5, 0], 4)).toEqual({ x: 200, y: 96 });
    expect(anchorPoint(box, [1, 0.5], 4)).toEqual({ x: 304, y: 150 });
  });

  it("sit on the rounded tip of a diamond, not the corner of its box", () => {
    const d = { ...box, type: "diamond", roundness: { type: 2 } };
    // vertical radius = 25% of half height (51) → tip is 51*0.25/4 ≈ 3.19 below the box top
    expect(anchorPoint(d, [0.5, 0]).y).toBeCloseTo(103.19, 1);
    expect(anchorPoint({ ...d, roundness: null }, [0.5, 0]).y).toBe(100);
  });

  it("nearest within radius, skipping lines, deleted and excluded shapes", () => {
    const shapes = [
      box,
      { ...box, id: "line", type: "line" },
      { ...box, id: "gone", isDeleted: true },
    ];
    expect(nearestAnchor(shapes, { x: 205, y: 104 }, 16)).toMatchObject({ id: "a", at: [0.5, 0] });
    expect(nearestAnchor(shapes, { x: 230, y: 130 }, 16)).toBeNull();
    expect(nearestAnchor(shapes, { x: 205, y: 104 }, 16, "a")).toBeNull();
  });
});

describe("moveEndpoint", () => {
  const arrow = {
    x: 10,
    y: 20,
    points: [
      [0, 0],
      [50, 0],
      [100, 40],
    ] as [number, number][],
  };

  it("moves the end and recomputes size", () => {
    const r = moveEndpoint(arrow, "end", { x: 210, y: 20 });
    expect(r.points.at(-1)).toEqual([200, 0]);
    expect(r).toMatchObject({ x: 10, y: 20, width: 200, height: 0 });
  });

  it("moves the start, keeping the other points in place", () => {
    const r = moveEndpoint(arrow, "start", { x: 0, y: 0 });
    expect(r).toMatchObject({ x: 0, y: 0 });
    expect(r.points).toEqual([
      [0, 0],
      [60, 20],
      [110, 60],
    ]);
    expect(endpoint({ ...arrow, ...r }, "end")).toEqual(endpoint(arrow, "end"));
  });
});

describe("line ends as targets", () => {
  const line = {
    id: "l",
    type: "line",
    x: 0,
    y: 0,
    width: 100,
    height: 0,
    angle: 0,
    points: [
      [0, 0],
      [100, 0],
    ] as [number, number][],
  };

  it("snaps to another line's end, never to itself", () => {
    expect(nearestTarget([box, line], { x: 104, y: 3 }, 16)).toMatchObject({
      id: "l",
      end: "end",
      x: 100,
      y: 0,
    });
    expect(nearestTarget([line], { x: 104, y: 3 }, 16, "l")).toBeNull();
  });

  it("resolves to the other line's current end; gone or wrong kind → null", () => {
    expect(resolveTarget({ ...line, x: 50 }, { id: "l", end: "end" }, 2)).toEqual({ x: 150, y: 0 });
    expect(resolveTarget(undefined, { id: "l", end: "end" }, 0)).toBeNull();
    expect(resolveTarget({ ...line, isDeleted: true }, { id: "l", end: "end" }, 0)).toBeNull();
    expect(resolveTarget(box, { id: "a", at: [0.5, 0] }, 0)).toEqual({ x: 200, y: 100 });
  });
});
