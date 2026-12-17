import { describe, expect, it } from "vitest";
import { isId, newId } from "./ids.ts";

describe("newId", () => {
  it("has the kind prefix and 20 random chars", () => {
    const id = newId("user");
    expect(id).toMatch(/^usr_[0-9a-z]{20}$/);
    expect(isId("user", id)).toBe(true);
    expect(isId("space", id)).toBe(false);
  });

  it("does not repeat", () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => newId("session")));
    expect(ids.size).toBe(10_000);
  });
});
