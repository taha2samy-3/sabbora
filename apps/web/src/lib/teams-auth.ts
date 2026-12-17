// Signing in inside Teams (ADR 0033). The tab is a third-party iframe: the IdP can't be shown
// there and our Lax cookie isn't sent. So the tab opens a Teams auth popup (a top-level window on
// our origin), the person signs in there, and the popup hands the tab a one-time code. The tab
// trades the code for its own session with a partitioned SameSite=None cookie.
import "server-only";
import { schema } from "@sabbora/db";
import { and, eq, isNull } from "drizzle-orm";
import { decrypt, randomToken, sha256 } from "./crypto.ts";
import { getDb } from "./db.ts";
import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import { createSession } from "./session.ts";
import { valkey } from "./valkey.ts";

const HANDOFF_TTL_S = 60;
const key = (code: string) => `teams:handoff:${sha256(code)}`;

/** a one-time code for the popup's session, valid for a minute */
export async function createHandoff(sessionId: string): Promise<string> {
  const v = await valkey();
  if (!v) throw new HttpError(503, "Teams sign-in needs Valkey");
  const code = randomToken(32);
  await v.set(key(code), sessionId, { EX: HANDOFF_TTL_S });
  return code;
}

/** trade the code (once) for a new embedded session of the same person */
export async function redeemHandoff(code: string): Promise<void> {
  const env = getEnv();
  if (!env.TEAMS_ENABLED) throw new HttpError(404, "Teams is off");
  if (!env.APP_URL.startsWith("https://")) throw new HttpError(400, "Teams needs https");
  const v = await valkey();
  if (!v) throw new HttpError(503, "Teams sign-in needs Valkey");
  const sessionId = await v.getDel(key(code));
  if (!sessionId) throw new HttpError(400, "the sign-in code is invalid or used");
  const [s] = await getDb()
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.id, sessionId), isNull(schema.sessions.revokedAt)))
    .limit(1);
  if (!s?.userId || s.kind !== "user" || s.expiresAt.getTime() <= Date.now())
    throw new HttpError(400, "the sign-in expired");
  await createSession({
    kind: "user",
    userId: s.userId,
    // the same IdP grant, so the 15-minute IdP check keeps working for this session too
    idpRefreshToken: s.idpRefreshTokenEnc
      ? decrypt(s.idpRefreshTokenEnc, env.APP_ENCRYPTION_KEY)
      : null,
    idpIdToken: s.idpIdTokenEnc ? decrypt(s.idpIdTokenEnc, env.APP_ENCRYPTION_KEY) : null,
    embedded: true,
  });
}
