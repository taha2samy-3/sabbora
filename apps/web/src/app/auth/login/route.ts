import { type NextRequest, NextResponse } from "next/server";
import { getEnv, isSecureUrl } from "../../../lib/env.ts";
import { buildLoginUrl, FLOW_COOKIE, FLOW_MAX_AGE, sealFlow } from "../../../lib/oidc.ts";
import { safeReturnTo } from "../../../lib/request-info.ts";

export async function GET(req: NextRequest) {
  const env = getEnv();
  try {
    const { url, flow } = await buildLoginUrl(
      safeReturnTo(req.nextUrl.searchParams.get("returnTo")),
    );
    const res = NextResponse.redirect(url);
    res.cookies.set(FLOW_COOKIE, sealFlow(flow), {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecureUrl(env.APP_URL),
      path: "/auth",
      maxAge: FLOW_MAX_AGE,
    });
    return res;
  } catch (err) {
    console.error("[auth] cannot start OIDC login:", (err as Error).message);
    return NextResponse.redirect(`${env.APP_URL}/login?error=idp_unreachable`);
  }
}
