// Admin CLI — runs with plain Node 24 (type stripping), no Next.js.
//   pnpm --filter @sabbora/web cli root:reset     (or: mise run root:reset)
import { createDb } from "@sabbora/db";
import { getEnv } from "./lib/env.ts";
import { resetRoot } from "./lib/root.ts";

const command = process.argv[2];
const env = getEnv();
const { db, client } = createDb(env.DATABASE_URL, { max: 1 });

try {
  switch (command) {
    case "root:reset": {
      const url = await resetRoot(db, env);
      console.log(
        `Root password and TOTP cleared, root sessions revoked.\nSet a new password within 1 hour:\n  ${url}`,
      );
      break;
    }
    default:
      console.log(
        "Usage: cli <command>\n\nCommands:\n  root:reset   clear root password/TOTP and print a new setup link",
      );
      process.exitCode = command ? 1 : 0;
  }
} finally {
  await client.end();
}
