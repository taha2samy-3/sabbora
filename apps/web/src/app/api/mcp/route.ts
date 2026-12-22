// The MCP endpoint (ADR 0034): Streamable HTTP, stateless. Each request signs in with its
// personal access token and gets a fresh server acting as that user.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromBearer } from "../../../lib/api-tokens.ts";
import { getDb } from "../../../lib/db.ts";
import { HttpError } from "../../../lib/http.ts";
import { buildMcpServer } from "../../../lib/mcp/server.ts";
import { mcpLimiterForTokens } from "../../../lib/rate-limit.ts";

export const dynamic = "force-dynamic";
// a picture comes in base64 inside the JSON: 10 MB of file is about 14 MB of request
const MAX_REQUEST_BYTES = 16 * 1024 * 1024;

async function serve(req: Request): Promise<Response> {
  let actor: Awaited<ReturnType<typeof userFromBearer>>;
  try {
    actor = await userFromBearer(getDb(), req.headers.get("authorization"));
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 401;
    return Response.json(
      { error: (e as Error).message },
      { status, headers: { "WWW-Authenticate": 'Bearer realm="sabbora"' } },
    );
  }
  // per token, across replicas: a runaway agent can't flood the instance
  const rate = await mcpLimiterForTokens().hit(actor.tokenId ?? actor.user.id);
  if (!rate.ok)
    return Response.json(
      { error: `too many MCP calls for this token: retry in ${rate.retryAfterS}s` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterS) } },
    );
  if (Number(req.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES)
    return Response.json({ error: "request too large" }, { status: 413 });
  const server = buildMcpServer({
    user: actor.user,
    scope: actor.scope,
    tokenId: actor.tokenId,
    allowedSpaceIds: actor.allowedSpaceIds,
    allowedCollectionIds: actor.allowedCollectionIds,
    allowedSceneIds: actor.allowedSceneIds,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: any instance answers any request
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;
