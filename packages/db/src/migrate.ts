// Applies SQL migrations from ./drizzle. Runs on the host (mise run db:migrate)
// and in the `migrate` container (Node 24 runs this .ts file directly — ADR 0016).
// In Kubernetes every web pod runs it before starting (ADR 0035): an advisory lock makes the
// pods take turns, and the ones after the first find nothing left to do.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./client.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const MIGRATION_LOCK = 7_301_960_421; // any fixed number, the same for every Sabbora process
const { db, client } = createDb(url, { max: 1 });
try {
  await client`select pg_advisory_lock(${MIGRATION_LOCK})`;
  await migrate(db, { migrationsFolder });
  console.log("migrations applied");
} finally {
  await client`select pg_advisory_unlock(${MIGRATION_LOCK})`.catch(() => undefined);
  await client.end();
}
