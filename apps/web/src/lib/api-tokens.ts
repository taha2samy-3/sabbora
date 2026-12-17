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

export type TokenScope = "read" | "write";
export const TOKEN_PREFIX = "sab_";
const TOUCH_EVERY_MS = 60_000;

/** a new token; the plain value is returned once and never stored */
export async function createApiToken(
  db: DbLike,
  userId: string,
  input: { name: string; scope: TokenScope; days: number },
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
    expiresAt,
  });
  await audit(db, {
    actorType: "user",
    actorId: userId,
    action: "api_token.create",
    targetType: "api_token",
    targetId: id,
    metadata: { name, scope: input.scope, days },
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
  if (rows.length)
    await audit(db, {
      actorType: "user",
      actorId: userId,
      action: "api_token.revoke",
      targetType: "api_token",
      targetId: id,
    });
}

/** `Authorization: Bearer sab_…` → the token's user (active) and scope, or a 401 */
export async function userFromBearer(db: DbLike, header: string | null) {
  const token = /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];
  if (!token?.startsWith(TOKEN_PREFIX))
    throw new HttpError(401, "a personal access token is required");
  const [row] = await db
    .select({ token: schema.apiTokens, user: schema.users })
    .from(schema.apiTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.apiTokens.userId))
    .where(and(eq(schema.apiTokens.tokenHash, sha256(token)), isNull(schema.apiTokens.revokedAt)))
    .limit(1);
  const now = Date.now();
  if (!row || row.token.expiresAt.getTime() <= now || row.user.status !== "active")
    throw new HttpError(401, "the token is invalid, expired or revoked");
  if (!row.token.lastUsedAt || now - row.token.lastUsedAt.getTime() > TOUCH_EVERY_MS)
    await db
      .update(schema.apiTokens)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(schema.apiTokens.id, row.token.id));
  return { user: row.user, scope: row.token.scope, tokenId: row.token.id };
}
