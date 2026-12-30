// OIDC Back-Channel Logout 1.0 §2.6: which logout_token claims we accept. Pure, so it is tested
// without a Keycloak. The signature is checked by the route before these claims are trusted.

export type LogoutClaims = {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  sid?: unknown;
  iat?: unknown;
  exp?: unknown;
  jti?: unknown;
  nonce?: unknown;
  events?: unknown;
};

const EVENT = "http://schemas.openid.net/event/backchannel-logout";
/** how old (or how far in the future, for clock skew) a logout token may be */
export const LOGOUT_TOKEN_MAX_AGE_S = 300;

/** null when the token is acceptable, else the reason it is not */
export function logoutClaimsError(
  claims: LogoutClaims,
  expect: { issuer: string; clientId: string; nowS?: number },
): string | null {
  const now = expect.nowS ?? Math.floor(Date.now() / 1000);
  if (claims.iss !== expect.issuer) return "wrong issuer";
  // the token must be meant for us, not for another client of the same realm
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(expect.clientId)) return "wrong audience";
  if (typeof claims.iat !== "number" || Math.abs(now - claims.iat) > LOGOUT_TOKEN_MAX_AGE_S)
    return "too old";
  if (typeof claims.exp === "number" && claims.exp < now) return "expired";
  if (typeof claims.jti !== "string" || !claims.jti) return "missing jti";
  if (claims.nonce !== undefined) return "nonce not allowed";
  const events = claims.events as Record<string, unknown> | undefined;
  if (!events || typeof events !== "object" || !(EVENT in events)) return "not a logout event";
  if (typeof claims.sub !== "string" || !claims.sub) return "missing sub";
  return null;
}
