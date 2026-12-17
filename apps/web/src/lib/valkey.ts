// Valkey (Redis protocol) for caches and counters shared by every instance. Optional: without
// REDIS_URL, or while Valkey is down, callers get null and use their in-memory fallback.
import { createClient } from "redis";
import { getEnv } from "./env.ts";

const connect = (url: string) =>
  createClient({
    url,
    socket: { connectTimeout: 1_000, reconnectStrategy: (n: number) => (n > 3 ? false : 200) },
  });
export type Valkey = ReturnType<typeof connect>;
let client: Promise<Valkey | null> | null = null;
let retryAt = 0;

export function valkey(): Promise<Valkey | null> {
  const url = getEnv().REDIS_URL;
  if (!url) return Promise.resolve(null);
  if (client) return client;
  if (Date.now() < retryAt) return Promise.resolve(null);
  const pending = (async () => {
    const c = connect(url);
    c.on("error", () => {}); // reported once below; reconnects are the client's job
    try {
      await c.connect();
      c.on("end", () => {
        client = null;
      });
      return c;
    } catch (e) {
      console.warn("[valkey] not reachable, using in-memory fallbacks:", (e as Error).message);
      client = null;
      retryAt = Date.now() + 30_000;
      return null;
    }
  })();
  client = pending;
  return pending;
}
