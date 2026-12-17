import { type NextRequest, NextResponse } from "next/server";
import { audit } from "../../../lib/audit.ts";
import { decrypt } from "../../../lib/crypto.ts";
import { getDb } from "../../../lib/db.ts";
import { getEnv } from "../../../lib/env.ts";
import { endSessionUrl } from "../../../lib/oidc.ts";
import { clientIp } from "../../../lib/request-info.ts";
import { clearSessionCookie, getCurrentSession, revokeSessionById } from "../../../lib/session.ts";

/** POST only (a link/GET would allow logout CSRF). Origin must be our own. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (req.headers.get("origin") !== new URL(env.APP_URL).origin) {
    return new NextResponse("Bad origin", { status: 403 });
  }
  const current = await getCurrentSession();
  let target = `${env.APP_URL}/login?loggedOut=1`;
  if (current) {
    await revokeSessionById(current.session.id, "logout");
    const actorId = current.kind === "user" ? current.user.id : current.root.id;
    await audit(getDb(), {
      actorType: current.kind,
      actorId,
      action: "auth.logout",
      ip: clientIp(req.headers),
    });
    if (current.kind === "root") {
      target = `${env.APP_URL}/root/login`;
    } else {
      // RP-initiated logout: also end the IdP session
      const idToken = current.session.idpIdTokenEnc
        ? decrypt(current.session.idpIdTokenEnc, env.APP_ENCRYPTION_KEY)
        : null;
      const url = await endSessionUrl(idToken, target).catch(() => null);
      if (url) target = url.href;
    }
  }
  await clearSessionCookie();
  return NextResponse.redirect(target, { status: 303 });
}
