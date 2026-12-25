// RFC 9728 OAuth 2.0 Protected Resource Metadata for MCP (Phase 6).
import { getEnv } from "../../../lib/env.ts";

export const dynamic = "force-dynamic";

export function GET() {
  const env = getEnv();
  return Response.json(
    {
      resource: `${env.APP_URL}/api/mcp`,
      authorization_servers: [env.OIDC_ISSUER],
      bearer_methods_supported: ["header"],
      scopes_supported: ["read", "write"],
      resource_documentation: `${env.APP_URL}/account`,
    },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
