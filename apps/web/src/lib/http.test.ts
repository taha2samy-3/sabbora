import { describe, expect, it, vi } from "vitest";

vi.mock("./session.ts", () => ({ getCurrentSession: vi.fn() }));
const { handle, HttpError } = await import("./http.ts");

describe("handle", () => {
  it("answers bad JSON bodies with 400, not 500", async () => {
    const res = await handle(async () => Response.json(JSON.parse("{not json")));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid JSON body" });
  });
  it("keeps HttpError statuses and hides other errors", async () => {
    expect((await handle(async () => Promise.reject(new HttpError(409, "x")))).status).toBe(409);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handle(async () => Promise.reject(new Error("boom")))).status).toBe(500);
    spy.mockRestore();
  });
});
