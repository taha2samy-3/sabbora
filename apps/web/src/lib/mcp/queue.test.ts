import { describe, expect, it } from "vitest";
import { BoardQueue, createPauseStore, QueueError } from "./queue.ts";

describe("BoardQueue", () => {
  it("serializes writes to the same board in FIFO order", async () => {
    const q = new BoardQueue({ maxQueued: 10, maxPerMinute: 100 });
    const events: string[] = [];
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const p1 = q.run("scn_1", async () => {
      events.push("1:start");
      await delay(30);
      events.push("1:end");
      return 1;
    });
    const p2 = q.run("scn_1", async () => {
      events.push("2:start");
      await delay(10);
      events.push("2:end");
      return 2;
    });
    const p3 = q.run("scn_2", async () => {
      events.push("other:start");
      return 3;
    });

    const results = await Promise.all([p1, p2, p3]);
    expect(results.map((r) => r.value)).toEqual([1, 2, 3]);
    expect(events.indexOf("1:end")).toBeLessThan(events.indexOf("2:start"));
    expect(events.indexOf("other:start")).toBeLessThan(events.indexOf("1:end"));
    expect(q.depth("scn_1")).toBe(0);
  });

  it("rejects with 429 when queue overflows or rate limit triggers", async () => {
    const q = new BoardQueue({ maxQueued: 1, maxPerMinute: 2 });
    let release!: () => void;
    const hold = new Promise<void>((r) => {
      release = r;
    });
    const p1 = q.run("scn_x", () => hold);
    await expect(q.run("scn_x", async () => "no")).rejects.toBeInstanceOf(QueueError);
    release();
    await p1;

    const q2 = new BoardQueue({ maxQueued: 10, maxPerMinute: 2, windowMs: 10_000 });
    await q2.run("b", async () => 1);
    await q2.run("b", async () => 2);
    await expect(q2.run("b", async () => 3)).rejects.toMatchObject({ status: 429 });
  });
});

describe("createPauseStore", () => {
  const fakeKv = () => {
    const data = new Map<string, string>();
    return {
      data,
      kv: {
        get: async (k: string) => data.get(k) ?? null,
        set: async (k: string, v: string) => data.set(k, v),
        del: async (k: string) => data.delete(k),
      },
    };
  };

  it("shares the pause through Valkey: another replica sees it", async () => {
    const { kv } = fakeKv();
    const a = createPauseStore(async () => kv);
    const b = createPauseStore(async () => kv);
    await a.set("scn_1", true, "reviewing");
    expect(await b.get("scn_1")).toMatchObject({ reason: "reviewing" });
    await b.set("scn_1", false);
    expect(await a.get("scn_1")).toBeNull();
  });

  it("falls back to memory without Valkey, or when it fails", async () => {
    const none = createPauseStore(async () => null);
    await none.set("scn_2", true);
    expect(await none.get("scn_2")).not.toBeNull();
    const broken = createPauseStore(async () => ({
      get: async () => {
        throw new Error("down");
      },
      set: async () => {
        throw new Error("down");
      },
      del: async () => {
        throw new Error("down");
      },
    }));
    await broken.set("scn_3", true);
    expect(await broken.get("scn_3")).not.toBeNull();
  });
});
