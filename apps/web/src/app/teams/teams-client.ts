"use client";
// Browser side of the Teams tabs (ADR 0033): start the SDK, sign in through the Teams popup.
import type * as Teams from "@microsoft/teams-js";

let sdk: Promise<typeof Teams | null> | null = null;

/** the Teams SDK, initialized; null when the page isn't running inside Teams */
export function teams(): Promise<typeof Teams | null> {
  sdk ??= (async () => {
    const t = await import("@microsoft/teams-js");
    try {
      await Promise.race([
        t.app.initialize(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("not in Teams")), 4000)),
      ]);
      return t;
    } catch {
      return null;
    }
  })();
  return sdk;
}

export async function signedIn(): Promise<boolean> {
  const res = await fetch("/api/me", { cache: "no-store" });
  return res.ok;
}

/** the Teams auth popup signs in on our origin; the code it returns buys this frame a session */
export async function signInWithPopup(): Promise<void> {
  const t = await teams();
  if (!t) throw new Error("Open this page inside Microsoft Teams");
  const code = await t.authentication.authenticate({
    url: `${location.origin}/teams/auth-start`,
    width: 600,
    height: 640,
  });
  const res = await fetch("/api/teams/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!res.ok) throw new Error((await res.text()) || "Sign-in failed");
}
