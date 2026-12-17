// Server-side sessions (ADR 0014, spec 04 §7).
import "server-only";
import { type SessionKind, type SessionScope, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { audit } from "./audit.ts";
import { instanceRoleFor, profileFromClaims } from "./claims.ts";
import { decrypt, encrypt, randomToken, sha256 } from "./crypto.ts";
import { getDb } from "./db.ts";
import { getEnv, isSecureUrl } from "./env.ts";
import { afterGroupSync, syncIdpGroups } from "./groups.ts";
import { sessionRevoked } from "./live-events.ts";
import { refreshTokens } from "./oidc.ts";
import { clientIp } from "./request-info.ts";

export const SESSION_COOKIE = "sabbora_session";
const MIN = 60_000;
const HOUR = 60 * MIN;
const LIMITS: Record<SessionKind, { idle: number; absolute: number }> = {
  user: { idle: 8 * HOUR, absolute: 7 * 24 * HOUR },
  root: { idle: HOUR, absolute: HOUR },
};
const IDP_REFRESH_EVERY = 15 * MIN;
const TOUCH_EVERY = MIN;

type NewSession = {
  kind: SessionKind;
  scope?: SessionScope;
  userId?: string;
  rootId?: string;
  idpRefreshToken?: string | null;
  idpIdToken?: string | null;
  /** a session for the app inside a Teams iframe: a third-party, partitioned cookie (ADR 0033) */
  embedded?: boolean;
};

/** Creates a session row and sets the cookie. Call only from route handlers / server actions. */
export async function createSession(s: NewSession): Promise<void> {
  const env = getEnv();
  const h = await headers();
  const token = randomToken(32);
  const now = Date.now();
  const limits = LIMITS[s.kind];
  const key = env.APP_ENCRYPTION_KEY;
  await getDb()
    .insert(schema.sessions)
    .values({
      id: newId("session"),
      tokenHash: sha256(token),
      kind: s.kind,
      scope: s.scope ?? "full",
      userId: s.userId ?? null,
      rootId: s.rootId ?? null,
      idpRefreshTokenEnc: s.idpRefreshToken ? encrypt(s.idpRefreshToken, key) : null,
      idpIdTokenEnc: s.idpIdToken ? encrypt(s.idpIdToken, key) : null,
      idpRefreshedAt: s.kind === "user" ? new Date(now) : null,
      expiresAt: new Date(now + limits.absolute),
      idleExpiresAt: new Date(now + limits.idle),
      ip: clientIp(h),
      userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
    });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    ...(s.embedded
      ? { sameSite: "none" as const, secure: true, partitioned: true }
      : { sameSite: "lax" as const, secure: isSecureUrl(env.APP_URL) }),
    path: "/",
    maxAge: Math.floor(limits.absolute / 1000),
  });
}

async function loadSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = getDb();
  const [session] = await db
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.tokenHash, sha256(token)), isNull(schema.sessions.revokedAt)))
    .limit(1);
  if (!session) return null;

  const now = Date.now();
  if (session.expiresAt.getTime() <= now || session.idleExpiresAt.getTime() <= now) {
    await revokeSessionById(session.id, "expired");
    return null;
  }

  if (session.kind === "user") {
    const ok = await maybeRefreshIdp(session);
    if (!ok) return null;
  }

  if (now - session.lastSeenAt.getTime() > TOUCH_EVERY) {
    await db
      .update(schema.sessions)
      .set({
        lastSeenAt: new Date(now),
        idleExpiresAt: new Date(
          Math.min(now + LIMITS[session.kind].idle, session.expiresAt.getTime()),
        ),
      })
      .where(eq(schema.sessions.id, session.id));
  }
  return session;
}

/**
 * Re-validates the user with the IdP every 15 min (spec 04 §3.3): a disabled IdP account
 * makes the refresh fail, which kills the session. Group changes update the instance role.
 */
async function maybeRefreshIdp(session: typeof schema.sessions.$inferSelect): Promise<boolean> {
  if (!session.idpRefreshTokenEnc || !session.userId) return true;
  if (session.idpRefreshedAt && Date.now() - session.idpRefreshedAt.getTime() < IDP_REFRESH_EVERY)
    return true;
  const env = getEnv();
  const db = getDb();
  // claim the refresh atomically: concurrent requests must not reuse a rotating refresh token
  const claimed = await db
    .update(schema.sessions)
    .set({ idpRefreshedAt: new Date() })
    .where(
      and(
        eq(schema.sessions.id, session.id),
        session.idpRefreshedAt
          ? eq(schema.sessions.idpRefreshedAt, session.idpRefreshedAt)
          : isNull(schema.sessions.idpRefreshedAt),
      ),
    )
    .returning({ id: schema.sessions.id });
  if (claimed.length === 0) return true; // another request is refreshing right now
  try {
    const tokens = await refreshTokens(decrypt(session.idpRefreshTokenEnc, env.APP_ENCRYPTION_KEY));
    const claims = tokens.claims();
    if (claims) {
      const profile = profileFromClaims(claims as Record<string, unknown>, env.OIDC_GROUPS_CLAIM);
      const [user] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, session.userId));
      if (user?.status !== "active") {
        await revokeSessionById(session.id, "user_inactive");
        return false;
      }
      const role =
        user.instanceRole === "guest"
          ? "guest"
          : instanceRoleFor(profile.groups, env.OIDC_ADMIN_GROUPS);
      if (role !== user.instanceRole) {
        await db
          .update(schema.users)
          .set({ instanceRole: role })
          .where(eq(schema.users.id, user.id));
        await audit(db, {
          actorType: "system",
          action: "user.role_changed",
          targetType: "user",
          targetId: user.id,
          metadata: { from: user.instanceRole, to: role, via: "idp_refresh" },
        });
      }
      // and the IdP groups, so leaving a group in the IdP takes its access away (spec 04 §3.2)
      await afterGroupSync(await syncIdpGroups(db, user.id, profile.groups));
    }
    await db
      .update(schema.sessions)
      .set({
        idpRefreshedAt: new Date(),
        idpRefreshTokenEnc: tokens.refresh_token
          ? encrypt(tokens.refresh_token, env.APP_ENCRYPTION_KEY)
          : session.idpRefreshTokenEnc,
        idpIdTokenEnc: tokens.id_token
          ? encrypt(tokens.id_token, env.APP_ENCRYPTION_KEY)
          : session.idpIdTokenEnc,
      })
      .where(eq(schema.sessions.id, session.id));
    return true;
  } catch (err) {
    console.warn(`[auth] IdP refresh failed for session ${session.id}:`, (err as Error).message);
    await revokeSessionById(session.id, "idp_refresh_failed");
    return false;
  }
}

/** Current session + principal, deduplicated per request. */
export const getCurrentSession = cache(async () => {
  const session = await loadSession();
  if (!session) return null;
  const db = getDb();
  if (session.kind === "user" && session.userId) {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, session.userId));
    if (user?.status !== "active") return null;
    return { kind: "user" as const, session, user };
  }
  if (session.kind === "root" && session.rootId) {
    const [root] = await db
      .select()
      .from(schema.rootAccounts)
      .where(eq(schema.rootAccounts.id, session.rootId));
    if (!root) return null;
    return { kind: "root" as const, session, root };
  }
  return null;
});

export async function requireUser(returnTo = "/") {
  const current = await getCurrentSession();
  if (current?.kind === "root") redirect("/root");
  if (!current) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  return current;
}

export async function requireRoot(opts: { allowEnrollment?: boolean } = {}) {
  const current = await getCurrentSession();
  if (current?.kind !== "root") redirect("/root/login");
  if (current.session.scope === "totp-enroll" && !opts.allowEnrollment) redirect("/root/totp");
  return current;
}

export async function revokeSessionById(id: string, reason: string) {
  await getDb()
    .update(schema.sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.sessions.id, id), isNull(schema.sessions.revokedAt)));
  if (reason !== "logout") console.info(`[auth] session ${id} revoked: ${reason}`);
  // open boards of this session disconnect right away (spec 04 §7)
  await sessionRevoked(id);
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}
