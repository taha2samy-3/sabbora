// Per-key request limits shared by every web replica (Valkey), with an in-memory fallback when
// Valkey is not set up or not reachable. Fixed one-minute windows: simple and cheap (one INCR).

type KV = {
  incr(key: string): Promise<number>;
  pExpire(key: string, ms: number): Promise<unknown>;
  pTTL(key: string): Promise<number>;
};

export type RateResult = { ok: true } | { ok: false; retryAfterS: number };

export function createRateLimiter(opts: {
  limit: number;
  windowMs?: number;
  prefix: string;
  kv: () => Promise<KV | null>;
}) {
  const windowMs = opts.windowMs ?? 60_000;
  const local = new Map<string, { start: number; count: number }>();

  const inMemory = (key: string, now: number): RateResult => {
    let w = local.get(key);
    if (!w || now - w.start >= windowMs) {
      w = { start: now, count: 0 };
      local.set(key, w);
    }
    w.count++;
    if (local.size > 10_000)
      for (const [k, v] of local) if (now - v.start >= windowMs) local.delete(k);
    if (w.count <= opts.limit) return { ok: true };
    return { ok: false, retryAfterS: Math.max(1, Math.ceil((w.start + windowMs - now) / 1000)) };
  };

  return {
    async hit(key: string, now = Date.now()): Promise<RateResult> {
      if (opts.limit <= 0) return { ok: true }; // 0 turns the limit off
      const c = await opts.kv().catch(() => null);
      if (c) {
        try {
          const k = `${opts.prefix}:${key}`;
          const count = await c.incr(k);
          if (count === 1) await c.pExpire(k, windowMs);
          if (count <= opts.limit) return { ok: true };
          const ttl = await c.pTTL(k);
          if (ttl < 0) await c.pExpire(k, windowMs); // a key that lost its expiry
          return {
            ok: false,
            retryAfterS: Math.max(1, Math.ceil((ttl > 0 ? ttl : windowMs) / 1000)),
          };
        } catch {
          // fall back to this replica's own count
        }
      }
      return inMemory(key, now);
    },
  };
}

/** MCP calls per token per minute; MCP_RATE_LIMIT_PER_MIN overrides it, 0 turns it off. */
export function mcpRateLimit(): number {
  const raw = process.env.MCP_RATE_LIMIT_PER_MIN;
  const n = raw === undefined || raw === "" ? 240 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 240;
}

let mcpLimiter: ReturnType<typeof createRateLimiter> | null = null;
export function mcpLimiterForTokens() {
  mcpLimiter ??= createRateLimiter({
    limit: mcpRateLimit(),
    prefix: "sab:rl:mcp",
    kv: async () => (await import("./valkey.ts")).valkey(),
  });
  return mcpLimiter;
}

let authCallbackLimiter: ReturnType<typeof createRateLimiter> | null = null;
/** P0.10 security hardening: cap OIDC callback attempts per client IP per minute. */
export function authCallbackLimiterForIp() {
  authCallbackLimiter ??= createRateLimiter({
    limit: 60,
    prefix: "sab:rl:oidc",
    kv: async () => (await import("./valkey.ts")).valkey(),
  });
  return authCallbackLimiter;
}
