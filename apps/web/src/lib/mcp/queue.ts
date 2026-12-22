// Per-board serialization queue, rate limiter, and AI pause registry for MCP writes.
// Prevents concurrent AI calls from fighting over Postgres `FOR UPDATE` row locks on the same
// board while letting requests to different boards run in parallel. Pure + unit tested.

export type QueueResult<T> = { value: T; waitedMs: number; queueDepth: number };

export class QueueError extends Error {
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(status: number, message: string, retryAfterMs = 1000) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export class BoardQueue {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly depths = new Map<string, number>();
  private readonly hits = new Map<string, number[]>();
  private readonly maxQueued: number;
  private readonly maxPerMinute: number;
  private readonly windowMs: number;

  constructor(opts: { maxQueued?: number; maxPerMinute?: number; windowMs?: number } = {}) {
    this.maxQueued = opts.maxQueued ?? 16;
    this.maxPerMinute = opts.maxPerMinute ?? 120;
    this.windowMs = opts.windowMs ?? 60_000;
  }

  depth(boardId: string): number {
    return this.depths.get(boardId) ?? 0;
  }

  /** Check sliding-window rate limit for (boardId). Returns retryAfterMs if blocked, else 0. */
  checkRateLimit(key: string, now = Date.now()): number {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.maxPerMinute) {
      const oldest = recent[0] ?? now;
      this.hits.set(key, recent);
      return Math.max(200, this.windowMs - (now - oldest));
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5_000) {
      for (const [k, list] of this.hits) {
        if (!list.length || (list.at(-1) ?? 0) <= cutoff) this.hits.delete(k);
      }
    }
    return 0;
  }

  /**
   * Run `fn` exclusively for `boardId` (FIFO order). Rejects immediately with 429 if the queue
   * is saturated or the per-board rate limit is exceeded.
   */
  async run<T>(
    boardId: string,
    fn: () => Promise<T>,
    opts: { skipRateLimit?: boolean; rateKey?: string } = {},
  ): Promise<QueueResult<T>> {
    if (!opts.skipRateLimit) {
      const retryAfterMs = this.checkRateLimit(opts.rateKey ?? boardId);
      if (retryAfterMs > 0) {
        throw new QueueError(
          429,
          `Too many AI updates on this board. Retry in ${Math.ceil(retryAfterMs / 1000)}s.`,
          retryAfterMs,
        );
      }
    }
    const currentDepth = this.depth(boardId);
    if (currentDepth >= this.maxQueued) {
      throw new QueueError(
        429,
        `Board write queue is busy (${currentDepth} pending). Batch changes with apply_board_ops or retry shortly.`,
        1500,
      );
    }

    const started = Date.now();
    this.depths.set(boardId, currentDepth + 1);
    const prev = this.tails.get(boardId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextTail = prev.then(() => gate);
    this.tails.set(boardId, nextTail);

    await prev;
    const waitedMs = Date.now() - started;
    try {
      const value = await fn();
      return { value, waitedMs, queueDepth: Math.max(0, this.depth(boardId) - 1) };
    } finally {
      const left = this.depth(boardId) - 1;
      if (left <= 0) {
        this.depths.delete(boardId);
        if (this.tails.get(boardId) === nextTail) this.tails.delete(boardId);
      } else {
        this.depths.set(boardId, left);
      }
      release();
    }
  }
}

export type PauseState = { pausedAt: number; reason?: string };

/** The few Valkey commands the pause store needs (lets tests pass a fake). */
type KV = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { EX?: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
};

const PAUSE_TTL_S = 7 * 24 * 3600; // a forgotten pause ends after a week

/**
 * Boards where a user paused AI edits. Stored in Valkey so every web replica sees it (the MCP
 * route is stateless: any replica may serve the next call); in memory when Valkey is not set up
 * or not reachable.
 */
export function createPauseStore(kv: () => Promise<KV | null>) {
  const local = new Map<string, PauseState>();
  const key = (boardId: string) => `sab:ai-pause:${boardId}`;
  return {
    async set(boardId: string, paused: boolean, reason?: string) {
      const state: PauseState = { pausedAt: Date.now(), reason };
      if (paused) local.set(boardId, state);
      else local.delete(boardId);
      const c = await kv().catch(() => null);
      if (!c) return;
      try {
        if (paused) await c.set(key(boardId), JSON.stringify(state), { EX: PAUSE_TTL_S });
        else await c.del(key(boardId));
      } catch {
        // the in-memory copy still applies on this replica
      }
    },
    async get(boardId: string): Promise<PauseState | null> {
      const c = await kv().catch(() => null);
      if (c) {
        try {
          const raw = await c.get(key(boardId));
          return raw ? (JSON.parse(raw) as PauseState) : null;
        } catch {
          // fall through to the local copy
        }
      }
      return local.get(boardId) ?? null;
    },
  };
}

const pauses = createPauseStore(async () => (await import("../valkey.ts")).valkey());
export const boardWriteQueue = new BoardQueue();

export function setBoardAiPaused(boardId: string, paused: boolean, reason?: string) {
  return pauses.set(boardId, paused, reason);
}

export function getBoardAiPauseState(boardId: string) {
  return pauses.get(boardId);
}

export async function isBoardAiPaused(boardId: string): Promise<boolean> {
  return (await pauses.get(boardId)) !== null;
}
