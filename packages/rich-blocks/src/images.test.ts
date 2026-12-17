import { describe, expect, it } from "vitest";
import { boardImagePath, imageMarkdown } from "./images.ts";

const FILE = "/api/scenes/scn_abc123/files/0123456789abcdef";

describe("boardImagePath", () => {
  it("accepts a board file path", () => {
    expect(boardImagePath(FILE)).toBe(FILE);
    expect(boardImagePath(`  ${FILE} `)).toBe(FILE);
  });
  it("accepts the same file as a full URL on this origin only", () => {
    expect(boardImagePath(`https://sabbora.example${FILE}`, "https://sabbora.example")).toBe(FILE);
    expect(boardImagePath(`https://evil.example${FILE}`, "https://sabbora.example")).toBeNull();
    expect(boardImagePath(`https://sabbora.example${FILE}`)).toBeNull(); // origin unknown
  });
  it("refuses everything else", () => {
    for (const src of [
      "https://example.com/cat.png",
      "//example.com/cat.png",
      "/api/scenes/scn_abc123/thumbnail",
      "/api/scenes/scn_abc123/files/short",
      "/api/scenes/../files/0123456789abcdef",
      `${FILE}?x=1`,
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "",
      null,
    ])
      expect(boardImagePath(src, "https://sabbora.example")).toBeNull();
    expect(
      boardImagePath(`https://sabbora.example${FILE}?a=1`, "https://sabbora.example"),
    ).toBeNull();
  });
});

describe("imageMarkdown", () => {
  it("uses the file name without its extension as the alt text", () => {
    expect(imageMarkdown("diagram.png", FILE)).toBe(`![diagram](${FILE})`);
    expect(imageMarkdown("a [b].jpeg", FILE)).toBe(`![a b](${FILE})`);
    expect(imageMarkdown(".png", FILE)).toBe(`![image](${FILE})`);
  });
});
