import { describe, expect, it } from "vitest";
import { buildPptx, slidesFromElements } from "./zip-and-slides.ts";

describe("pptx slide deck builder", () => {
  it("extracts RTL-aware slides from Excalidraw frames and creates a valid ZIP/PPTX", () => {
    const slides = slidesFromElements("Architecture", [
      { id: "f1", type: "frame", name: "شرح الـ BFF" },
      { id: "t1", type: "text", frameId: "f1", text: "خطوة 1: تسجيل الدخول" },
      { id: "f2", type: "frame", name: "Envoy ExtAuthz" },
      { id: "t2", type: "text", frameId: "f2", text: "Validates session cookie" },
    ]);
    expect(slides).toHaveLength(2);
    expect(slides[0]?.title).toBe("شرح الـ BFF");

    const bytes = buildPptx("Architecture", slides);
    // ZIP magic bytes: PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("ppt/slides/slide1.xml");
    expect(text).toContain("ppt/slides/slide2.xml");
    expect(text).toContain('rtl="1"');
  });
});
