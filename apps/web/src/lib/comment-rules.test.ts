import { describe, expect, it } from "vitest";
import { canDeleteThread } from "./comment-rules.ts";

describe("canDeleteThread", () => {
  it("lets editors delete any thread", () => {
    expect(canDeleteThread({ id: "u1", editor: true }, ["u2", "u3"])).toBe(true);
  });
  it("lets a commenter delete a thread made only of their own messages", () => {
    expect(canDeleteThread({ id: "u1", editor: false }, ["u1", "u1"])).toBe(true);
  });
  it("refuses a commenter when someone else replied, or a former member wrote in it", () => {
    expect(canDeleteThread({ id: "u1", editor: false }, ["u1", "u2"])).toBe(false);
    expect(canDeleteThread({ id: "u1", editor: false }, ["u1", null])).toBe(false);
    expect(canDeleteThread({ id: "u1", editor: false }, [])).toBe(false);
  });
});
