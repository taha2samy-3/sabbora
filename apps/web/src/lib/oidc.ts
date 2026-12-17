// OIDC client (ADR 0003, ADR 0009). Authorization Code + PKCE, discovery-based.
import * as oidc from "openid-client";
import { decrypt, encrypt } from "./crypto.ts";
import { getEnv } from "./env.ts";

let configPromise: Promise<oidc.Configuration> | null = null;

/** http:// issuers are only accepted for *.localhost (dev, ADR 0012) or with OIDC_ALLOW_INSECURE. */
function allowInsecure(issuer: URL): boolean {
  if (issuer.protocol !== "http:") return false;
  const h = issuer.hostname;
  return h === "localhost" || h.endsWith(".localhost") || getEnv().OIDC_ALLOW_INSECURE;
}

export function getOidcConfig(): Promise<oidc.Configuration> {
  if (!configPromise) {
    const env = getEnv();
    const issuer = new URL(env.OIDC_ISSUER);
    if (issuer.protocol === "http:" && !allowInsecure(issuer)) {
      throw new Error(
        "OIDC_ISSUER must use https:// (set OIDC_ALLOW_INSECURE=true only for testing)",
      );
    }
    configPromise = oidc
      .discovery(
        issuer,
        env.OIDC_CLIENT_ID,
        env.OIDC_CLIENT_SECRET,
        undefined,
        allowInsecure(issuer) ? { execute: [oidc.allowInsecureRequests] } : undefined,
      )
      .catch((err) => {
        configPromise = null; // retry discovery on the next request
        throw err;
      });
  }
  return configPromise;
}

export const callbackUrl = () => `${getEnv().APP_URL}/auth/callback`;

// ── login flow state: kept in a short-lived encrypted cookie ──
export const FLOW_COOKIE = "sabbora_oidc";
export const FLOW_MAX_AGE = 600;

export type FlowState = {
  verifier: string;
  state: string;
  nonce: string;
  returnTo: string;
  at: number;
};

export const sealFlow = (f: FlowState) => encrypt(JSON.stringify(f), getEnv().APP_ENCRYPTION_KEY);

export function openFlow(sealed: string | undefined): FlowState | null {
  if (!sealed) return null;
  try {
    const f = JSON.parse(decrypt(sealed, getEnv().APP_ENCRYPTION_KEY)) as FlowState;
    return Date.now() - f.at < FLOW_MAX_AGE * 1000 ? f : null;
  } catch {
    return null;
  }
}

export async function buildLoginUrl(returnTo: string) {
  const config = await getOidcConfig();
  const flow: FlowState = {
    verifier: oidc.randomPKCECodeVerifier(),
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    returnTo,
    at: Date.now(),
  };
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: callbackUrl(),
    scope: getEnv().OIDC_SCOPES,
    code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
    code_challenge_method: "S256",
    state: flow.state,
    nonce: flow.nonce,
  });
  return { url, flow };
}

export async function exchangeCode(currentUrl: URL, flow: FlowState) {
  const config = await getOidcConfig();
  return oidc.authorizationCodeGrant(config, currentUrl, {
    pkceCodeVerifier: flow.verifier,
    expectedState: flow.state,
    expectedNonce: flow.nonce,
    idTokenExpected: true,
  });
}

export async function refreshTokens(refreshToken: string) {
  return oidc.refreshTokenGrant(await getOidcConfig(), refreshToken);
}

export async function endSessionUrl(
  idToken: string | null,
  postLogoutRedirect: string,
): Promise<URL | null> {
  const config = await getOidcConfig();
  if (!config.serverMetadata().end_session_endpoint) return null;
  const params: Record<string, string> = {
    post_logout_redirect_uri: postLogoutRedirect,
    client_id: getEnv().OIDC_CLIENT_ID,
  };
  if (idToken) params.id_token_hint = idToken;
  return oidc.buildEndSessionUrl(config, params);
}
