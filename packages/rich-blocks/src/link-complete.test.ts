import { describe, expect, it } from "vitest";
import { linkMarkdown, linkTrigger } from "./link-complete.ts";

describe("link completion", () => {
  it("spots [[ and @ triggers before the caret", () => {
    expect(linkTrigger("see [[Road")).toEqual({ kind: "board", query: "Road", from: 4 });
    expect(linkTrigger("[[")).toEqual({ kind: "board", query: "", from: 0 });
    expect(linkTrigger("ask @bo")).toEqual({ kind: "person", query: "bo", from: 4 });
    expect(linkTrigger("@")).toEqual({ kind: "person", query: "", from: 0 });
    expect(linkTrigger("@@")).toEqual({ kind: "person", query: "", from: 0 });
    expect(linkTrigger("task @@al")).toEqual({ kind: "person", query: "al", from: 5 });
    expect(linkTrigger("(@سارة")).toEqual({ kind: "person", query: "سارة", from: 1 });
    expect(linkTrigger("mail me a@b")).toBeNull();
    expect(linkTrigger("[[done]] then")).toBeNull();
    expect(linkTrigger("plain text")).toBeNull();
  });

  it("writes a safe Markdown link", () => {
    expect(linkMarkdown("board", { label: "Plan [v2]", href: "/s/scn_1" })).toBe(
      "[Plan \\[v2\\]](/s/scn_1)",
    );
    expect(linkMarkdown("person", { label: "Bob Designer", href: "/u/usr_1" })).toBe(
      "[@Bob Designer](/u/usr_1)",
    );
  });
});
