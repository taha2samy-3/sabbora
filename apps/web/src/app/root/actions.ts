"use server";
// Root account server actions (spec 04 §4). Next.js checks the Origin of server actions.
import { schema } from "@sabbora/db";
import { eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { audit } from "../../lib/audit.ts";
import { getDb } from "../../lib/db.ts";
import { getEnv } from "../../lib/env.ts";
import { clientIp, ipAllowed } from "../../lib/request-info.ts";
import {
  bootstrapTokenValid,
  checkTotp,
  getRoot,
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  openTotpSecret,
  setRootPassword,
  validatePassword,
  verifyPassword,
} from "../../lib/root.ts";
import { createSession, getCurrentSession } from "../../lib/session.ts";

export type FormState = { error?: string } | undefined;

const GENERIC = "Invalid email, password or code.";

async function guard() {
  const env = getEnv();
  const ip = clientIp(await headers());
  if (!env.ROOT_LOGIN_ENABLED || !ipAllowed(ip, env.ROOT_ALLOWED_IPS)) notFound();
  return { env, ip };
}

export async function rootLogin(_: FormState, form: FormData): Promise<FormState> {
  const { env, ip } = await guard();
  const db = getDb();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(form.get("password") ?? "");
  const code = String(form.get("code") ?? "");

  const root = await getRoot(db);
  if (!root?.passwordHash) return { error: GENERIC };
  if (root.lockedUntil && root.lockedUntil.getTime() > Date.now()) {
    return { error: "Too many failed attempts. Try again later." };
  }

  const failed = async (reason: string): Promise<FormState> => {
    // atomic increment; lock when the threshold is reached
    const [row] = await db
      .update(schema.rootAccounts)
      .set({ failedAttempts: sql`${schema.rootAccounts.failedAttempts} + 1` })
      .where(eq(schema.rootAccounts.id, root.id))
      .returning({ attempts: schema.rootAccounts.failedAttempts });
    if (row && row.attempts >= MAX_FAILED_ATTEMPTS) {
      await db
        .update(schema.rootAccounts)
        .set({ lockedUntil: new Date(Date.now() + LOCKOUT_MS), failedAttempts: 0 })
        .where(eq(schema.rootAccounts.id, root.id));
      await audit(db, {
        actorType: "system",
        action: "root.locked",
        targetType: "root",
        targetId: root.id,
        ip,
      });
    }
    await audit(db, {
      actorType: "system",
      action: "root.login_failed",
      targetType: "root",
      targetId: root.id,
      metadata: { reason },
      ip,
    });
    return { error: GENERIC };
  };

  if (email !== root.email || !(await verifyPassword(root.passwordHash, password)))
    return failed("password");

  let scope: "full" | "totp-enroll" = "totp-enroll";
  if (root.totpConfirmedAt && root.totpSecretEnc) {
    const counter = checkTotp(
      root.email,
      openTotpSecret(root.totpSecretEnc, env.APP_ENCRYPTION_KEY),
      code,
      root.totpLastCounter,
    );
    if (counter === null) return failed("totp");
    await db
      .update(schema.rootAccounts)
      .set({ totpLastCounter: counter })
      .where(eq(schema.rootAccounts.id, root.id));
    scope = "full";
  }

  await db
    .update(schema.rootAccounts)
    .set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(schema.rootAccounts.id, root.id));
  await createSession({ kind: "root", rootId: root.id, scope });
  await audit(db, {
    actorType: "root",
    actorId: root.id,
    action: "auth.login",
    metadata: { scope },
    ip,
  });
  redirect(scope === "full" ? "/root" : "/root/totp");
}

export async function setupRootPassword(_: FormState, form: FormData): Promise<FormState> {
  const { ip } = await guard();
  const db = getDb();
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  const root = await getRoot(db);
  if (!bootstrapTokenValid(root, token))
    return { error: "This setup link is invalid or expired. Run: mise run root:reset" };
  if (password !== String(form.get("confirm") ?? "")) return { error: "Passwords do not match." };
  const problem = validatePassword(password);
  if (problem) return { error: problem };
  await setRootPassword(db, root.id, password);
  await audit(db, { actorType: "root", actorId: root.id, action: "root.password_set", ip });
  redirect("/root/login?setup=1");
}

export async function confirmTotp(_: FormState, form: FormData): Promise<FormState> {
  const { env, ip } = await guard();
  const current = await getCurrentSession();
  if (current?.kind !== "root") redirect("/root/login");
  const db = getDb();
  const root = current.root;
  if (!root.totpSecretEnc) return { error: "Reload the page to generate a new secret." };
  const counter = checkTotp(
    root.email,
    openTotpSecret(root.totpSecretEnc, env.APP_ENCRYPTION_KEY),
    String(form.get("code") ?? ""),
    null,
  );
  if (counter === null)
    return { error: "That code is not valid. Check your device clock and try again." };

  await db
    .update(schema.rootAccounts)
    .set({ totpConfirmedAt: new Date(), totpLastCounter: counter })
    .where(eq(schema.rootAccounts.id, root.id));
  await db
    .update(schema.sessions)
    .set({ scope: "full" })
    .where(eq(schema.sessions.id, current.session.id));
  await audit(db, { actorType: "root", actorId: root.id, action: "root.totp_enrolled", ip });
  redirect("/root");
}
