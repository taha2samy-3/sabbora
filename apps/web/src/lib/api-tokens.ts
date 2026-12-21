// Personal access tokens (ADR 0034): what the MCP server signs in with. A token acts as its user,
// with that user's access on every board; "read" tokens can't change anything.
import "server-only";
import { type DbLike, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { audit } from "./audit.ts";
import { randomToken, sha256 } from "./crypto.ts";

import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import { apiTokenRevoked } from "./live-events.ts";

export type TokenScope = "read" | "write";
export const TOKEN_PREFIX = "sab_";
const TOUCH_EVERY_MS = 60_000;
const CACHE_TTL_MS = 20_000;

export type TokenAuth = {
  user: typeof schema.users.$inferSelect;
  scope: TokenScope;
  tokenId: string;
  allowedSpaceIds: string[] | null;
  allowedCollectionIds: string[] | null;
  allowedSceneIds: string[] | null;
};

type CacheEntry = { auth: TokenAuth; cachedAt: number; expiresAtMs: number; lastUsedAtMs: number };
const tokenCache = new Map<string, CacheEntry>();

/** Remove a token from this instance's short-lived auth cache immediately. */
export function invalidateTokenCache(tokenId?: string) {
  if (!tokenId) {
    tokenCache.clear();
    return;
  }
  for (const [hash, entry] of tokenCache) {
    if (entry.auth.tokenId === tokenId) tokenCache.delete(hash);
  }
}

/** a new token; the plain value is returned once and never stored */
export async function createApiToken(
  db: DbLike,
  userId: string,
  input: {
    name: string;
    scope: TokenScope;
    days: number;
    allowedSpaceIds?: string[] | null;
    allowedCollectionIds?: string[] | null;
    allowedSceneIds?: string[] | null;
  },
) {
  const max = getEnv().API_TOKEN_MAX_DAYS;
  const days = Math.min(Math.max(1, Math.floor(input.days)), max);
  const name = input.name.trim().slice(0, 100);
  if (!name) throw new HttpError(400, "name the token");
  const token = `${TOKEN_PREFIX}${randomToken(32)}`;
  const id = newId("apiToken");
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  await db.insert(schema.apiTokens).values({
    id,
    userId,
    name,
    tokenHash: sha256(token),
    scope: input.scope,
    prefix: token.slice(0, 10),
    allowedSpaceIds: input.allowedSpaceIds?.length ? input.allowedSpaceIds : null,
    allowedCollectionIds: input.allowedCollectionIds?.length ? input.allowedCollectionIds : null,
    allowedSceneIds: input.allowedSceneIds?.length ? input.allowedSceneIds : null,
    expiresAt,
  });
  await audit(db, {
    actorType: "user",
    actorId: userId,
    action: "api_token.create",
    targetType: "api_token",
    targetId: id,
    metadata: {
      name,
      scope: input.scope,
      days,
      scoped: Boolean(
        input.allowedSpaceIds?.length ||
          input.allowedCollectionIds?.length ||
          input.allowedSceneIds?.length,
      ),
    },
  });
  return { id, token, expiresAt };
}

export function listApiTokens(db: DbLike, userId: string) {
  return db
    .select({
      id: schema.apiTokens.id,
      name: schema.apiTokens.name,
      scope: schema.apiTokens.scope,
      prefix: schema.apiTokens.prefix,
      expiresAt: schema.apiTokens.expiresAt,
      lastUsedAt: schema.apiTokens.lastUsedAt,
      createdAt: schema.apiTokens.createdAt,
    })
    .from(schema.apiTokens)
    .where(and(eq(schema.apiTokens.userId, userId), isNull(schema.apiTokens.revokedAt)))
    .orderBy(desc(schema.apiTokens.createdAt));
}

export async function revokeApiToken(db: DbLike, userId: string, id: string) {
  const rows = await db
    .update(schema.apiTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(schema.apiTokens.id, id),
        eq(schema.apiTokens.userId, userId),
        isNull(schema.apiTokens.revokedAt),
      ),
    )
    .returning({ id: schema.apiTokens.id });
  if (rows.length) {
    invalidateTokenCache(id);
    await apiTokenRevoked(id);
    await audit(db, {
      actorType: "user",
      actorId: userId,
      action: "api_token.revoke",
      targetType: "api_token",
      targetId: id,
    });
  }
}

/** `Authorization: Bearer sab_…` → the token's user (active) and scope, or a 401 */
export async function userFromBearer(db: DbLike, header: string | null): Promise<TokenAuth> {
  const token = /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];
  if (!token?.startsWith(TOKEN_PREFIX))
    throw new HttpError(401, "a personal access token is required");
  const hash = sha256(token);
  const now = Date.now();
  const cached = tokenCache.get(hash);
  if (
    cached &&
    now - cached.cachedAt < CACHE_TTL_MS &&
    cached.expiresAtMs > now &&
    cached.auth.user.status === "active"
  ) {
    return cached.auth;
  }
  const [row] = await db
    .select({ token: schema.apiTokens, user: schema.users })
    .from(schema.apiTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.apiTokens.userId))
    .where(and(eq(schema.apiTokens.tokenHash, hash), isNull(schema.apiTokens.revokedAt)))
    .limit(1);
  if (!row || row.token.expiresAt.getTime() <= now || row.user.status !== "active") {
    tokenCache.delete(hash);
    throw new HttpError(401, "the token is invalid, expired or revoked");
  }
  const lastUsedAtMs = row.token.lastUsedAt?.getTime() ?? 0;
  if (!lastUsedAtMs || now - lastUsedAtMs > TOUCH_EVERY_MS)
    await db
      .update(schema.apiTokens)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(schema.apiTokens.id, row.token.id));
  const auth: TokenAuth = {
    user: row.user,
    scope: row.token.scope,
    tokenId: row.token.id,
    allowedSpaceIds: row.token.allowedSpaceIds ?? null,
    allowedCollectionIds: row.token.allowedCollectionIds ?? null,
    allowedSceneIds: row.token.allowedSceneIds ?? null,
  };
  if (tokenCache.size > 2_000) tokenCache.clear();
  tokenCache.set(hash, {
    auth,
    cachedAt: now,
    expiresAtMs: row.token.expiresAt.getTime(),
    lastUsedAtMs: now,
  });
  return auth;
}
