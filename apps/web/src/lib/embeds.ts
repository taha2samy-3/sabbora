// Public read-only embeds (`/embed/<token>`): the rules, kept pure so they can be unit tested.
// Embeds skip sign-in, so they follow the share-link policy (spec 04 §6.5) and more:
// off unless the instance enables them, owners only, and they always expire.

/** When a new embed expires: the asked days (default 30), never past the share-link cap. */
export function embedExpiry(
  days: number | null | undefined,
  maxDays: number,
  now = Date.now(),
): Date {
  const want = typeof days === "number" && Number.isFinite(days) && days >= 1 ? days : 30;
  return new Date(now + Math.min(Math.floor(want), maxDays) * 86_400_000);
}

// CSP source expressions we accept: 'self', or an http(s) origin with an optional "*." label.
const SOURCE = /^(?:'self'|https?:\/\/(?:\*\.)?[a-z0-9.-]+(?::\d{1,5})?)$/i;

/**
 * The `frame-ancestors` value for `/embed/*` from EMBED_FRAME_ANCESTORS. Anything that isn't a
 * plain origin (a bare `*`, a scheme, a path, a quote trick) is dropped; empty = 'self'.
 */
export function embedFrameAncestors(raw: string | undefined): string {
  const ok = (raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s && SOURCE.test(s));
  const list = [...new Set(["'self'", ...ok])];
  return `frame-ancestors ${list.join(" ")}`;
}

/** Only the owner of a board may publish it outside the company. */
export const canPublishEmbed = (role: string | null | undefined) => role === "owner";
