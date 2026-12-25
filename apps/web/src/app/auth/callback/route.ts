import { type NextRequest, NextResponse } from "next/server";
import { audit } from "../../../lib/audit.ts";
import { profileFromClaims } from "../../../lib/claims.ts";
import { getDb } from "../../../lib/db.ts";
import { getEnv } from "../../../lib/env.ts";
import { exchangeCode, FLOW_COOKIE, getOidcConfig, openFlow } from "../../../lib/oidc.ts";
import { LoginDenied, provisionUser } from "../../../lib/provision.ts";
import { authCallbackLimiterForIp } from "../../../lib/rate-limit.ts";
import { clientIp } from "../../../lib/request-info.ts";
import { createSession } from "../../../lib/session.ts";

export async function GET(req: NextRequest) {
  const env = getEnv();
  const fail = (error: string) => {
    const res = NextResponse.redirect(`${env.APP_URL}/login?error=${error}`);
    res.cookies.delete({ name: FLOW_COOKIE, path: "/auth" });
    return res;
  };

  const flow = openFlow(req.cookies.get(FLOW_COOKIE)?.value);
  if (!flow) return fail("flow_expired");
  if (req.nextUrl.searchParams.get("error")) return fail("idp_denied");

  // Behind Caddy req.url is the internal address; rebuild it on the public URL so the
  // redirect_uri sent to the token endpoint matches the one registered at the IdP.
  const currentUrl = new URL(`${req.nextUrl.pathname}${req.nextUrl.search}`, env.APP_URL);
  const ip = clientIp(req.headers);
  const rate = await authCallbackLimiterForIp().hit(ip ?? "unknown");
  if (!rate.ok) return fail("callback_failed");
  const db = getDb();

  let tokens: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    tokens = await exchangeCode(currentUrl, flow);
  } catch (err) {
    const e = err as Error & { error?: string; error_description?: string };
    console.warn("[auth] code exchange failed:", e.error ?? e.message, e.error_description ?? "");
    return fail("callback_failed");
  }

  const claims = (tokens.claims() ?? {}) as Record<string, unknown>;
  const issuer = (await getOidcConfig()).serverMetadata().issuer;
  try {
    const profile = profileFromClaims(claims, env.OIDC_GROUPS_CLAIM);
    const { user } = await provisionUser(db, {
      issuer,
      profile,
      rawClaims: claims,
      adminGroups: env.OIDC_ADMIN_GROUPS,
      allowedGroups: env.OIDC_ALLOWED_GROUPS,
      ip,
    });
    await createSession({
      kind: "user",
      userId: user.id,
      idpRefreshToken: tokens.refresh_token,
      idpIdToken: tokens.id_token,
    });
    await audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "auth.login",
      metadata: { issuer },
      ip,
    });
  } catch (err) {
    if (err instanceof LoginDenied) {
      await audit(db, {
        actorType: "system",
        action: "auth.login_denied",
        metadata: { issuer, sub: claims.sub, reason: err.reason },
        ip,
      });
      return fail(err.reason);
    }
    throw err;
  }

  const res = NextResponse.redirect(`${env.APP_URL}${flow.returnTo}`);
  res.cookies.delete({ name: FLOW_COOKIE, path: "/auth" });
  return res;
}
