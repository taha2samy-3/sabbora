import { describe, expect, it } from "vitest";
import { createRateLimiter, mcpRateLimit } from "./rate-limit.ts";

describe("createRateLimiter", () => {
  it("allows up to the limit per window, then asks to retry later (in memory)", async () => {
    const rl = createRateLimiter({ limit: 2, windowMs: 60_000, prefix: "t", kv: async () => null });
    expect(await rl.hit("tok", 0)).toEqual({ ok: true });
    expect(await rl.hit("tok", 1_000)).toEqual({ ok: true });
    expect(await rl.hit("tok", 2_000)).toEqual({ ok: false, retryAfterS: 58 });
    expect(await rl.hit("other", 2_000)).toEqual({ ok: true });
    expect(await rl.hit("tok", 60_000)).toEqual({ ok: true }); // a new window
  });

  it("counts in Valkey so every replica shares the limit", async () => {
    const counts = new Map<string, number>();
    const kv = {
      incr: async (k: string) => {
        const n = (counts.get(k) ?? 0) + 1;
        counts.set(k, n);
        return n;
      },
      pExpire: async () => true,
      pTTL: async () => 30_000,
    };
    const a = createRateLimiter({ limit: 1, prefix: "t", kv: async () => kv });
    const b = createRateLimiter({ limit: 1, prefix: "t", kv: async () => kv });
    expect(await a.hit("tok")).toEqual({ ok: true });
    expect(await b.hit("tok")).toEqual({ ok: false, retryAfterS: 30 });
  });

  it("a limit of 0 turns it off", async () => {
    const rl = createRateLimiter({ limit: 0, prefix: "t", kv: async () => null });
    for (let i = 0; i < 5; i++) expect(await rl.hit("tok")).toEqual({ ok: true });
  });
});

describe("mcpRateLimit", () => {
  it("reads MCP_RATE_LIMIT_PER_MIN", () => {
    const old = process.env.MCP_RATE_LIMIT_PER_MIN;
    process.env.MCP_RATE_LIMIT_PER_MIN = "30";
    expect(mcpRateLimit()).toBe(30);
    process.env.MCP_RATE_LIMIT_PER_MIN = "nope";
    expect(mcpRateLimit()).toBe(240);
    delete process.env.MCP_RATE_LIMIT_PER_MIN;
    expect(mcpRateLimit()).toBe(240);
    if (old !== undefined) process.env.MCP_RATE_LIMIT_PER_MIN = old;
  });
});
