import { createDb, type Db } from "@sabbora/db";
import { getEnv } from "./env.ts";

// one pool per process (survives dev hot reloads)
const g = globalThis as unknown as { __sabboraDb?: Db };

export function getDb(): Db {
  g.__sabboraDb ??= createDb(getEnv().DATABASE_URL).db;
  return g.__sabboraDb;
}
