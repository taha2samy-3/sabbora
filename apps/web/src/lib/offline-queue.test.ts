import { describe, expect, it } from "vitest";
import { enqueueSave, flushQueuedSaves, listQueuedSaves } from "./offline-queue.ts";

describe("offline save queue", () => {
  it("queues failed saves in order and flushes them when online", async () => {
    await enqueueSave("scn_test1", { step: 1 });
    await enqueueSave("scn_test1", { step: 2 });
    expect((await listQueuedSaves("scn_test1")).length).toBe(2);

    const seen: number[] = [];
    const res = await flushQueuedSaves("scn_test1", async (item) => {
      seen.push(Number(item.payload.step));
      return true;
    });
    expect(seen).toEqual([1, 2]);
    expect(res).toEqual({ sent: 2, remaining: 0 });
  });
});
