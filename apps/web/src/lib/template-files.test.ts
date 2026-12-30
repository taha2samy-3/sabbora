import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./storage.ts", () => ({ getObject: vi.fn(), putObject: vi.fn() }));

const { fileIdsOf } = await import("./template-files.ts");

describe("fileIdsOf", () => {
  it("lists each live image's file once", () => {
    expect(
      fileIdsOf([
        { type: "image", fileId: "a" },
        { type: "image", fileId: "a" },
        { type: "image", fileId: "b", isDeleted: true },
        { type: "rectangle", fileId: "c" },
        { type: "image", fileId: "" },
        { type: "image", fileId: "d" },
      ]),
    ).toEqual(["a", "d"]);
  });
});
