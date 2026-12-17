import { describe, expect, it } from "vitest";
import { signTicket, TICKET_TTL_S, verifyTicket } from "./ticket.ts";

const secret = "x".repeat(40);
const t = { sessionId: "ses_1", userId: "usr_1", sceneId: "scn_1" };

describe("tickets", () => {
  it("round-trips while fresh", () => {
    expect(verifyTicket(signTicket(t, secret, 0), secret, 1000)).toMatchObject(t);
  });
  it("expires", () => {
    expect(verifyTicket(signTicket(t, secret, 0), secret, (TICKET_TTL_S + 1) * 1000)).toBeNull();
  });
  it("rejects a changed body or another secret", () => {
    const token = signTicket(t, secret, 0);
    const [, mac] = token.split(".");
    const forged = `${Buffer.from(JSON.stringify({ ...t, sceneId: "scn_2", exp: 9e9 })).toString("base64url")}.${mac}`;
    expect(verifyTicket(forged, secret, 0)).toBeNull();
    expect(verifyTicket(token, "y".repeat(40), 0)).toBeNull();
    expect(verifyTicket("garbage", secret, 0)).toBeNull();
  });
});
