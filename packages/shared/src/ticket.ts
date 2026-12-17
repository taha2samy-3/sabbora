// Short-lived tickets for the realtime socket (spec 04 §7): the web signs who you are and for
// which board; the realtime server checks the signature and then the session and role itself.
// Node only (node:crypto): import "@sabbora/shared/ticket", never from browser code.
import { createHmac, timingSafeEqual } from "node:crypto";

export type Ticket = { sessionId: string; userId: string; sceneId: string; exp: number };
export const TICKET_TTL_S = 60;

const key = (secret: string) =>
  createHmac("sha256", secret).update("sabbora realtime ticket v1").digest();
const sign = (body: string, secret: string) =>
  createHmac("sha256", key(secret)).update(body).digest("base64url");

export function signTicket(t: Omit<Ticket, "exp">, secret: string, now = Date.now()): string {
  const body = Buffer.from(
    JSON.stringify({ ...t, exp: Math.floor(now / 1000) + TICKET_TTL_S }),
  ).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** The ticket's contents, or null when the signature is wrong or it has expired. */
export function verifyTicket(token: string, secret: string, now = Date.now()): Ticket | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString()) as Ticket;
    if (typeof t.exp !== "number" || t.exp * 1000 < now) return null;
    if (![t.sessionId, t.userId, t.sceneId].every((x) => typeof x === "string" && x.length < 100))
      return null;
    return t;
  } catch {
    return null;
  }
}
