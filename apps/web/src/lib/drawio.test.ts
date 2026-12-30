import { deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  expandCompressedDiagrams,
  exportToDrawioXml,
  parseDrawioXml,
  withFreshIds,
} from "./drawio.ts";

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

  it("gives every import fresh unique ids so two imports never collide", () => {
    const xml =
      '<mxGraphModel><root><mxCell id="2" value="A" vertex="1"><mxGeometry x="0" y="0" width="100" height="50"/></mxCell><mxCell id="3" vertex="1"><mxGeometry x="200" y="0" width="100" height="50"/></mxCell><mxCell id="4" edge="1" source="2" target="3"><mxGeometry relative="1"/></mxCell></root></mxGraphModel>';
    let n = 0;
    const make = () => `new_${++n}`;
    const first = withFreshIds(parseDrawioXml(xml), make);
    const second = withFreshIds(parseDrawioXml(xml), make);
    const ids = [...first, ...second].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => ["2", "3", "4", "2_lbl"].includes(id))).toBe(false);
    expect(new Set(first.map((e) => e.versionNonce)).size).toBeGreaterThan(1);
  });

  it("reads compressed diagrams (draw.io's default save format)", () => {
    const model =
      '<mxGraphModel><root><mxCell id="2" value="Zipped" vertex="1"><mxGeometry x="0" y="0" width="100" height="50"/></mxCell></root></mxGraphModel>';
    const packed = deflateRawSync(Buffer.from(encodeURIComponent(model))).toString("base64");
    const file = `<mxfile><diagram name="Page-1" id="p1">${packed}</diagram></mxfile>`;
    const plain = expandCompressedDiagrams(file, (b) => inflateRawSync(b).toString("utf8"));
    const els = parseDrawioXml(plain);
    expect(els.some((e) => e.type === "text" && e.text === "Zipped")).toBe(true);
  });
});
