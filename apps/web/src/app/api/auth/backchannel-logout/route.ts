// OIDC Back-Channel Logout 1.0 (verifies logout_token JWT against IdP JWKS & revokes sessions).
import { createPublicKey, verify } from "node:crypto";
import { schema } from "@sabbora/db";
import { and, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { audit } from "../../../../lib/audit.ts";
import { getDb } from "../../../../lib/db.ts";
import { getOidcConfig } from "../../../../lib/oidc.ts";
import { authCallbackLimiterForIp } from "../../../../lib/rate-limit.ts";
import { clientIp } from "../../../../lib/request-info.ts";

const b64urlToBuf = (s: string) => Buffer.from(s, "base64url");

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
    const jwksRes = await fetch(meta.jwks_uri, { signal: AbortSignal.timeout(4000) });
    const jwks = (await jwksRes.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
    const jwk = jwks.keys?.find((k) => !header.kid || k.kid === header.kid);
    if (!jwk) return Response.json({ error: "unknown signing key" }, { status: 400 });

    const pub = createPublicKey({ key: jwk as never, format: "jwk" });
    const ok = verify("RSA-SHA256", Buffer.from(`${hdrB64}.${payB64}`), pub, b64urlToBuf(sigB64));
    if (!ok) return Response.json({ error: "invalid signature" }, { status: 400 });

    const payload = JSON.parse(b64urlToBuf(payB64).toString("utf8")) as {
      iss?: string;
      sub?: string;
      nonce?: string;
      events?: Record<string, unknown>;
    };
    if (
      payload.iss !== meta.issuer ||
      payload.nonce !== undefined ||
      !payload.events?.["http://schemas.openid.net/event/backchannel-logout"] ||
      !payload.sub
    ) {
      return Response.json({ error: "invalid logout_token claims" }, { status: 400 });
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
