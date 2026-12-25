import { describe, expect, it } from "vitest";
import { exportToDrawioXml, parseDrawioXml } from "./drawio.ts";

describe("draw.io import/export", () => {
  it("exports shapes and arrows to valid mxfile XML and parses them back", () => {
    const xml = exportToDrawioXml("Auth Flow", [
      {
        id: "box1",
        type: "rectangle",
        x: 100,
        y: 80,
        width: 160,
        height: 70,
        strokeColor: "#1971c2",
        backgroundColor: "#e7f5ff",
      },
      {
        id: "box2",
        type: "diamond",
        x: 340,
        y: 80,
        width: 120,
        height: 90,
        strokeColor: "#2f9e44",
        backgroundColor: "transparent",
      },
      {
        id: "arr1",
        type: "arrow",
        startBinding: { elementId: "box1" },
        endBinding: { elementId: "box2" },
        strokeColor: "#1e1e1e",
      },
    ]);

    expect(xml).toContain("<mxfile");
    expect(xml).toContain('name="Auth Flow"');
    const parsed = parseDrawioXml(xml);
    expect(parsed.some((e) => e.id === "box1" && e.type === "rectangle")).toBe(true);
    expect(parsed.some((e) => e.id === "box2" && e.type === "diamond")).toBe(true);
    expect(parsed.some((e) => e.id === "arr1" && e.type === "arrow")).toBe(true);
  });

  it("rejects DOCTYPE/XXE payloads safely", () => {
    expect(() =>
      parseDrawioXml('<!DOCTYPE foo [<!ENTITY xxe "bad">]><mxGraphModel></mxGraphModel>'),
    ).toThrow(/DOCTYPE/i);
  });
});
