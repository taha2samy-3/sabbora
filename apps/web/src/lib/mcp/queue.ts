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

/** Tracks boards where a user paused AI mutations. */
const pausedBoards = new Map<string, { pausedAt: number; reason?: string }>();
export const boardWriteQueue = new BoardQueue();

export function setBoardAiPaused(boardId: string, paused: boolean, reason?: string) {
  if (paused) pausedBoards.set(boardId, { pausedAt: Date.now(), reason });
  else pausedBoards.delete(boardId);
}

export function getBoardAiPauseState(boardId: string) {
  return pausedBoards.get(boardId) ?? null;
}

export function isBoardAiPaused(boardId: string): boolean {
  return pausedBoards.has(boardId);
}
