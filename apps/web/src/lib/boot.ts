import { getDb } from "./db.ts";
import { getEnv } from "./env.ts";
import { ensureRootAccount } from "./root.ts";

/** Runs once per server start (instrumentation.ts). */
export async function boot(): Promise<void> {
  const env = getEnv(); // fail fast on bad configuration
  try {
    const setupUrl = await ensureRootAccount(getDb(), env);
    if (setupUrl) {
      console.warn(
        [
          "",
          "┌──────────────────────────────────────────────────────────────",
          "│ Sabbora root account has no password yet. Open this link",
          "│ within 1 hour to set it (then enroll TOTP):",
          `│   ${setupUrl}`,
          "│ Expired? Restart the server or run: mise run root:reset",
          "└──────────────────────────────────────────────────────────────",
          "",
        ].join("\n"),
      );
    }
  } catch (err) {
    console.error(
      "[boot] root bootstrap failed (are migrations applied?):",
      (err as Error).message,
    );
  }
}
