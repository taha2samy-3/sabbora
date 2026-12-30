// OIDC Back-Channel Logout 1.0 (verifies logout_token JWT against IdP JWKS & revokes sessions).
import { createPublicKey, verify } from "node:crypto";
import { schema } from "@sabbora/db";
import { and, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { audit } from "../../../../lib/audit.ts";
import { getDb } from "../../../../lib/db.ts";
import { getEnv } from "../../../../lib/env.ts";
import { LOGOUT_TOKEN_MAX_AGE_S, logoutClaimsError } from "../../../../lib/logout-token.ts";
import { getOidcConfig } from "../../../../lib/oidc.ts";
import { authCallbackLimiterForIp } from "../../../../lib/rate-limit.ts";
import { clientIp } from "../../../../lib/request-info.ts";
import { valkey } from "../../../../lib/valkey.ts";

const b64urlToBuf = (s: string) => Buffer.from(s, "base64url");

type Jwk = JsonWebKey & { kid?: string };
let jwksCache: { uri: string; keys: Jwk[]; at: number } | null = null;
/** the IdP's signing keys, cached 10 minutes (fetched again once when a kid is unknown) */
async function signingKeys(uri: string, kid: string | undefined): Promise<Jwk[]> {
  const fresh = jwksCache?.uri === uri && Date.now() - jwksCache.at < 600_000;
  if (fresh && jwksCache && (!kid || jwksCache.keys.some((k) => k.kid === kid)))
    return jwksCache.keys;
  const res = await fetch(uri, { signal: AbortSignal.timeout(4000) });
  const body = (await res.json()) as { keys?: Jwk[] };
  jwksCache = { uri, keys: body.keys ?? [], at: Date.now() };
  return jwksCache.keys;
}

// one-time use of each logout token (jti); in-memory fallback when Valkey is not configured
const seenJti = new Map<string, number>();
async function firstUse(jti: string): Promise<boolean> {
  const v = await valkey();
  if (v) {
    const ok = await v.set(`sab:bcl:${jti}`, "1", { NX: true, EX: LOGOUT_TOKEN_MAX_AGE_S * 2 });
    return ok === "OK";
  }
  const now = Date.now();
  for (const [k, t] of seenJti) if (now - t > LOGOUT_TOKEN_MAX_AGE_S * 2000) seenJti.delete(k);
  if (seenJti.has(jti)) return false;
  seenJti.set(jti, now);
  return true;
}

export async function POST(req: NextRequest) {
  const rate = await authCallbackLimiterForIp().hit(clientIp(req.headers) ?? "unknown");
  if (!rate.ok) return Response.json({ error: "rate_limited" }, { status: 429 });

  const form = await req.formData().catch(() => null);
  const token = String(form?.get("logout_token") ?? "");
  const parts = token.split(".");
  if (parts.length !== 3) return Response.json({ error: "invalid logout_token" }, { status: 400 });

  try {
    const [hdrB64, payB64, sigB64] = parts as [string, string, string];
    const header = JSON.parse(b64urlToBuf(hdrB64).toString("utf8")) as {
      alg?: string;
      kid?: string;
    };
    const meta = (await getOidcConfig()).serverMetadata();
    if (!meta.jwks_uri || header.alg !== "RS256") {
      return Response.json({ error: "unsupported token algorithm" }, { status: 400 });
    }
    const keys = await signingKeys(meta.jwks_uri, header.kid);
    const jwk = keys.find((k) => !header.kid || k.kid === header.kid);
    if (!jwk) return Response.json({ error: "unknown signing key" }, { status: 400 });

    const pub = createPublicKey({ key: jwk as never, format: "jwk" });
    const ok = verify("RSA-SHA256", Buffer.from(`${hdrB64}.${payB64}`), pub, b64urlToBuf(sigB64));
    if (!ok) return Response.json({ error: "invalid signature" }, { status: 400 });

    const payload = JSON.parse(b64urlToBuf(payB64).toString("utf8")) as {
      iss?: string;
      sub?: string;
      jti?: string;
    } & Parameters<typeof logoutClaimsError>[0];
    const bad = logoutClaimsError(payload, {
      issuer: String(meta.issuer),
      clientId: getEnv().OIDC_CLIENT_ID,
    });
    if (bad || !payload.iss || !payload.sub || !payload.jti) {
      return Response.json({ error: `invalid logout_token claims (${bad})` }, { status: 400 });
    }
    if (!(await firstUse(payload.jti))) {
      return Response.json({ error: "logout_token already used" }, { status: 400 });
    }

    const db = getDb();
    const ids = await db
      .select({ userId: schema.identities.userId })
      .from(schema.identities)
      .where(
        and(eq(schema.identities.issuer, payload.iss), eq(schema.identities.subject, payload.sub)),
      );
    for (const row of ids) {
      await db
        .update(schema.sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(schema.sessions.userId, row.userId), isNull(schema.sessions.revokedAt)));
      await audit(db, {
        actorType: "system",
        action: "auth.backchannel_logout",
        targetType: "user",
        targetId: row.userId,
      });
    }
    return new Response(null, { status: 200 });
  } catch {
    return Response.json({ error: "invalid logout_token" }, { status: 400 });
  }
}
