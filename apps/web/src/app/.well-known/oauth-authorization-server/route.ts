// RFC 8414 OAuth 2.0 Authorization Server Metadata pointing at the configured OIDC issuer (Phase 6).
import { getEnv } from "../../../lib/env.ts";

export const dynamic = "force-dynamic";

export function GET() {
  const env = getEnv();
  const base = env.OIDC_ISSUER.replace(/\/+$/, "");
  return Response.json(
    {
      issuer: env.OIDC_ISSUER,
      authorization_endpoint: `${base}/protocol/openid-connect/auth`,
      token_endpoint: `${base}/protocol/openid-connect/token`,
      jwks_uri: `${base}/protocol/openid-connect/certs`,
      scopes_supported: ["openid", "profile", "email", "offline_access", "read", "write"],
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
    },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
