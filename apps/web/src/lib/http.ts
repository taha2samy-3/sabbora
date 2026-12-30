// Helpers for JSON/binary route handlers.
import type { NextRequest } from "next/server";
import { getEnv } from "./env.ts";
import { getCurrentSession } from "./session.ts";

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Mutating requests must come from our own origin (cookies are SameSite=Lax, this is defense in depth). */
export function assertSameOrigin(req: NextRequest) {
  if (req.headers.get("origin") !== new URL(getEnv().APP_URL).origin)
    throw new HttpError(403, "bad origin");
}

export async function requireApiUser() {
  const current = await getCurrentSession();
  if (current?.kind !== "user") throw new HttpError(401, "not signed in");
  return current.user;
}

/** Reads the body with a hard size limit (checks Content-Length first, then the actual bytes). */
export async function readBody(req: NextRequest, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "payload too large");
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > maxBytes) throw new HttpError(413, "payload too large");
  return buf;
}

export function handle(fn: () => Promise<Response>): Promise<Response> {
  return fn().catch((err) => {
    if (err instanceof HttpError)
      return Response.json({ error: err.message }, { status: err.status });
    // JSON.parse on a request body: the client sent bad JSON, not a server fault (plan 0004 E2)
    if (err instanceof SyntaxError)
      return Response.json({ error: "invalid JSON body" }, { status: 400 });
    console.error("[api]", err);
    return Response.json({ error: "internal error" }, { status: 500 });
  });
}
