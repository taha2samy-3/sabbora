import { markdownToHtml } from "@sabbora/rich-blocks/markdown";
import { describe, expect, it } from "vitest";
import {
  boardLink,
  elementIdFromHref,
  elementLinkMarkdown,
  linkedElementIds,
  parseBoardLink,
} from "./board-links.ts";

describe("links to board objects", () => {
  it("reads the element id from an href, ignores other links", () => {
    expect(elementIdFromHref("#el=abc_1-Z")).toBe("abc_1-Z");
    expect(elementIdFromHref("http://sabbora.localhost/s/scn_1#el=xyz")).toBe("xyz");
    expect(elementIdFromHref("https://example.com")).toBeNull();
    expect(elementIdFromHref("#el=../x")).toBeNull();
    expect(elementIdFromHref(null)).toBeNull();
  });

  it("writes a safe Markdown link and finds links in a source", () => {
    expect(elementLinkMarkdown("Text: a [b]", "e1")).toBe("[Text: a \\[b\\]](#el=e1)");
    expect(elementLinkMarkdown("  ", "e1")).toBe("[object](#el=e1)");
    expect(linkedElementIds("see [A](#el=a) and [B](#el=b) and [A](#el=a)")).toEqual(["a", "b"]);
  });

  it("survives the Markdown sanitizer as a same-page link", () => {
    expect(markdownToHtml(elementLinkMarkdown("Box", "k9"))).toContain('<a href="#el=k9">Box</a>');
  });
});

describe("links across boards", () => {
  const origin = "http://sabbora.localhost";
  it("builds the canonical deep link", () => {
    expect(boardLink(origin, "scn_1")).toBe("http://sabbora.localhost/s/scn_1");
    expect(boardLink(origin, "scn_1", "e 1")).toBe("http://sabbora.localhost/s/scn_1?el=e%201");
  });

  it("parses board links on this origin only", () => {
    expect(parseBoardLink(`${origin}/s/scn_1?el=abc`, origin)).toEqual({
      sceneId: "scn_1",
      elementId: "abc",
    });
    expect(parseBoardLink("/s/scn_2", origin)).toEqual({ sceneId: "scn_2", elementId: null });
    expect(parseBoardLink("/s/scn_2#el=x1", origin)).toEqual({ sceneId: "scn_2", elementId: "x1" });
    expect(parseBoardLink("https://evil.example/s/scn_1", origin)).toBeNull();
    expect(parseBoardLink("/spaces/x", origin)).toBeNull();
    expect(parseBoardLink("/s/scn_1?el=../x", origin)).toEqual({
      sceneId: "scn_1",
      elementId: null,
    });
    expect(parseBoardLink("#el=abc", origin)).toBeNull();
    expect(parseBoardLink("javascript:alert(1)", origin)).toBeNull();
  });
});
