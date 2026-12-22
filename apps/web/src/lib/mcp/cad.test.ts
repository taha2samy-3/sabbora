import { describe, expect, it } from "vitest";
import {
  boardToMarkdown,
  buildDimensionLine,
  buildFrame,
  computeAlignment,
  describeElement,
  geometryOfLinear,
  inspectLayout,
  rerouteBoundArrows,
  resolveBoxOverlaps,
  routeArrowPoints,
  splitMarkdownSections,
  withMeta,
} from "./cad.ts";
import { type El, linear, shape } from "./elements.ts";

describe("CAD geometry & layout tools", () => {
  it("computes segment lengths, angles, and CAD descriptions", () => {
    const arr = linear("arrow", {
      points: [
        [0, 0],
        [100, 0],
        [100, 50],
      ],
    }) as unknown as El;
    const g = geometryOfLinear(arr);
    expect(g.segments).toHaveLength(2);
    expect(g.segments[0]).toMatchObject({ length: 100, angle_deg: 0 });
    expect(g.segments[1]).toMatchObject({ length: 50, angle_deg: 90 });

    const desc = describeElement(
      withMeta(arr, { layer: "flows", owner: "ai" }),
      new Map(),
      "cad",
      3,
    );
    expect(desc.layer).toBe("flows");
    expect(desc.z_index).toBe(3);
    expect(desc.segments).toBeTruthy();
  });

  it("detects overlaps and resolves them without moving locked boxes", () => {
    const a = { ...shape("rectangle", 0, 0, 150, 80), locked: true } as unknown as El;
    const b = shape("rectangle", 40, 20, 150, 80) as unknown as El;
    const audit = inspectLayout([a, b]);
    expect(audit.overlaps).toHaveLength(1);

    const patches = resolveBoxOverlaps(
      [
        { id: a.id, box: { x: 0, y: 0, width: 150, height: 80 }, fixed: true },
        { id: b.id, box: { x: 40, y: 20, width: 150, height: 80 } },
      ],
      20,
    );
    expect(patches.has(a.id)).toBe(false);
    expect(patches.has(b.id)).toBe(true);
  });

  it("routes arrows orthogonally around obstacles and reroutes when shapes move", () => {
    const from = { x: 0, y: 100, width: 100, height: 60 };
    const mid = { x: 200, y: 80, width: 100, height: 100 };
    const to = { x: 400, y: 100, width: 100, height: 60 };
    const pts = routeArrowPoints(from, to, "avoid", [mid]);
    expect(pts.length).toBeGreaterThanOrEqual(4);

    const s1 = shape("rectangle", 0, 0, 100, 60);
    const s2 = shape("rectangle", 300, 0, 100, 60);
    const arr = linear("arrow", { from: s1, to: s2 }) as unknown as El;
    const movedS2 = { ...s2, x: 500, y: 200 } as unknown as El;
    const rerouted = rerouteBoundArrows([s1 as unknown as El, movedS2, arr], new Set([s2.id]));
    expect(rerouted).toHaveLength(1);
    expect(rerouted[0]?.points).toBeTruthy();
  });

  it("aligns, distributes, builds dimension lines, frames, and round-trips Markdown sections", () => {
    const aligned = computeAlignment(
      [
        { id: "a", box: { x: 10, y: 0, width: 100, height: 50 } },
        { id: "b", box: { x: 200, y: 40, width: 100, height: 50 } },
        { id: "c", box: { x: 500, y: 20, width: 100, height: 50 } },
      ],
      "distribute_h",
    );
    expect(aligned.get("b")?.x).toBe(255);

    const dim = buildDimensionLine({ x1: 0, y1: 0, x2: 200, y2: 0, pxPerUnit: 50, unit: "m" });
    expect(dim).toHaveLength(2);
    expect(dim[1]?.text).toBe("4 m");

    const f = buildFrame("Slide 1", 0, 0, 600, 400);
    const md = boardToMarkdown("Spec", [
      f,
      {
        id: "m1",
        type: "image",
        frameId: f.id,
        x: 10,
        y: 10,
        version: 1,
        versionNonce: 1,
        customData: { kind: "rich-block", source: "Hello world" },
      },
    ]);
    expect(md).toContain("## Slide 1");
    expect(md).toContain("Hello world");

    const secs = splitMarkdownSections("# Intro\nA\n## Architecture\nB");
    expect(secs).toHaveLength(2);
    expect(secs[1]?.title).toBe("Architecture");
  });
});

describe("splitMarkdownSections and code fences", () => {
  it("keeps '#' lines inside ``` and ~~~ fences in their section", () => {
    const md =
      "# Setup\n```bash\n# install deps\nnpm i\n```\n~~~\n## not a heading\n~~~\n## Run\nnpm start";
    const secs = splitMarkdownSections(md);
    expect(secs.map((s) => s.title)).toEqual(["Setup", "Run"]);
    expect(secs[0]?.body).toContain("# install deps\nnpm i\n```");
    expect(secs[0]?.body).toContain("## not a heading");
  });

  it("a shorter or different fence does not close a longer one", () => {
    const md = "# A\n````md\n```\n# inner\n```\n````\n# B\nx";
    expect(splitMarkdownSections(md).map((s) => s.title)).toEqual(["A", "B"]);
  });
});
