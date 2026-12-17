// Root break-glass account (spec 04 §4, ADR 0003). Used by the web app AND the CLI,
// so this module must not import next/* or server-only.
import { hash, verify } from "@node-rs/argon2";
import { type Db, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import { Secret, TOTP } from "otpauth";
import { audit } from "./audit.ts";
import { decrypt, encrypt, randomToken, safeEqual, sha256 } from "./crypto.ts";
import type { Env } from "./env.ts";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60_000;
const BOOTSTRAP_TTL_MS = 60 * 60_000;

export type RootAccount = typeof schema.rootAccounts.$inferSelect;

export async function getRoot(db: Db): Promise<RootAccount | null> {
  const [root] = await db.select().from(schema.rootAccounts).limit(1);
  return root ?? null;
}

export function validatePassword(pw: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH)
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (pw.length > 256) return "Password is too long.";
  return null;
}

async function issueBootstrapToken(db: Db, rootId: string): Promise<string> {
  const token = randomToken(24);
  await db
    .update(schema.rootAccounts)
    .set({
      bootstrapTokenHash: sha256(token),
      bootstrapExpiresAt: new Date(Date.now() + BOOTSTRAP_TTL_MS),
    })
    .where(eq(schema.rootAccounts.id, rootId));
  return token;
}

/**
 * Called at server start. Creates the root account if missing:
 *  - ROOT_PASSWORD set   → hashed and stored
 *  - ROOT_PASSWORD empty → one-hour bootstrap link printed to the logs
 * Returns the setup URL when one was issued.
 */
export async function ensureRootAccount(db: Db, env: Env): Promise<string | null> {
  let root = await getRoot(db);
  if (!root) {
    const id = newId("root");
    await db.insert(schema.rootAccounts).values({
      id,
      email: env.ROOT_EMAIL.toLowerCase(),
      passwordHash: env.ROOT_PASSWORD ? await hash(env.ROOT_PASSWORD) : null,
    });
    await audit(db, {
      actorType: "system",
      action: "root.created",
      targetType: "root",
      targetId: id,
      metadata: { fromEnvPassword: Boolean(env.ROOT_PASSWORD) },
    });
    root = await getRoot(db);
  }
  if (!root || root.passwordHash) return null;
  if (root.bootstrapExpiresAt && root.bootstrapExpiresAt.getTime() > Date.now()) return null; // still valid; link already printed
  const token = await issueBootstrapToken(db, root.id);
  return `${env.APP_URL}/setup?token=${token}`;
}

/** CLI: wipe password + TOTP and issue a fresh bootstrap link. */
export async function resetRoot(db: Db, env: Env): Promise<string> {
  await ensureRootAccount(db, env);
  const root = await getRoot(db);
  if (!root) throw new Error("root account missing");
  await db
    .update(schema.rootAccounts)
    .set({
      passwordHash: null,
      totpSecretEnc: null,
      totpConfirmedAt: null,
      totpLastCounter: null,
      failedAttempts: 0,
      lockedUntil: null,
    })
    .where(eq(schema.rootAccounts.id, root.id));
  await db
    .update(schema.sessions)
    .set({ revokedAt: new Date() })
    .where(eq(schema.sessions.rootId, root.id));
  await audit(db, {
    actorType: "system",
    action: "root.reset",
    targetType: "root",
    targetId: root.id,
    metadata: { via: "cli" },
  });
  const token = await issueBootstrapToken(db, root.id);
  return `${env.APP_URL}/setup?token=${token}`;
}

export function bootstrapTokenValid(root: RootAccount | null, token: string): root is RootAccount {
  return Boolean(
    root?.bootstrapTokenHash &&
      root.bootstrapExpiresAt &&
      root.bootstrapExpiresAt.getTime() > Date.now() &&
      safeEqual(root.bootstrapTokenHash, sha256(token)),
  );
}

export async function setRootPassword(db: Db, rootId: string, password: string): Promise<void> {
  await db
    .update(schema.rootAccounts)
    .set({
      passwordHash: await hash(password),
      bootstrapTokenHash: null,
      bootstrapExpiresAt: null,
      failedAttempts: 0,
      lockedUntil: null,
    })
    .where(eq(schema.rootAccounts.id, rootId));
}

export const verifyPassword = (passwordHash: string, password: string) =>
  verify(passwordHash, password).catch(() => false);

// ── TOTP ──
const PERIOD = 30;

function totpFor(email: string, base32: string) {
  return new TOTP({
    issuer: "Sabbora",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: PERIOD,
    secret: Secret.fromBase32(base32),
  });
}

export const newTotpSecret = () => new Secret({ size: 20 }).base32;

export function totpUri(email: string, base32: string): string {
  return totpFor(email, base32).toString();
}

/**
 * Returns the accepted time-step counter, or null. Codes at or before `lastCounter`
 * are rejected so a sniffed code can't be replayed.
 */
export function checkTotp(
  email: string,
  base32: string,
  code: string,
  lastCounter: number | null,
): number | null {
  const token = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(token)) return null;
  const delta = totpFor(email, base32).validate({ token, window: 1 });
  if (delta === null) return null;
  const counter = Math.floor(Date.now() / 1000 / PERIOD) + delta;
  if (lastCounter !== null && counter <= lastCounter) return null;
  return counter;
}

export const sealTotpSecret = (base32: string, key: string) => encrypt(base32, key);
export const openTotpSecret = (enc: string, key: string) => decrypt(enc, key);
