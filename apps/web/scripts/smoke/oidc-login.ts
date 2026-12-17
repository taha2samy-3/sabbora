// Smoke test (P0.9): full OIDC login against the dev Keycloak, then logout.
// Usage: node scripts/smoke/oidc-login.ts [username] [password]
// Requires: mise run up  +  the web app (mise run dev, or the app profile).
const APP_URL = (process.env.APP_URL ?? "http://sabbora.localhost").replace(/\/$/, "");
const [username = "bob", password = "password"] = process.argv.slice(2);

const jar = new Map<string, string>();
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

async function go(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    redirect: "manual",
    headers: { ...(init.headers as Record<string, string>), cookie: cookieHeader() },
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair = "", ...attrs] = c.split(";");
    const i = pair.indexOf("=");
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    const expired = attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim()));
    if (expired || value === "") jar.delete(name);
    else jar.set(name, value);
  }
  return res;
}

/** Follows redirects, returning the final response and the list of visited URLs. */
async function follow(url: string, init: RequestInit = {}, max = 10) {
  const visited: string[] = [];
  let res = await go(url, init);
  visited.push(url);
  while (res.status >= 300 && res.status < 400 && max-- > 0) {
    const next = new URL(res.headers.get("location") ?? "", url).href;
    url = next;
    visited.push(url);
    res = await go(url);
  }
  return { res, url, visited };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${msg}`);
    process.exit(1);
  }
  console.log(`✓ ${msg}`);
}

// 1. protected page → IdP login form
const start = await follow(`${APP_URL}/`);
assert(
  start.url.includes("/idp/realms/"),
  `unauthenticated / redirects to the IdP (${new URL(start.url).pathname})`,
);
const html = await start.res.text();
const action = html
  .match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/)?.[1]
  ?.replaceAll("&amp;", "&");
assert(action, "Keycloak login form found");

// 2. submit credentials → callback → app
const login = await follow(action, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ username, password, credentialId: "" }),
});
assert(
  login.visited.some((u) => u.includes("/auth/callback")),
  "IdP redirected back to /auth/callback",
);
assert(
  login.url.startsWith(`${APP_URL}/spaces/spc_`),
  `landed on the personal space (${new URL(login.url).pathname})`,
);
assert(jar.has("sabbora_session"), "session cookie set");
const home = await login.res.text();
assert(home.includes("My boards"), "personal space is shown");
assert(home.toLowerCase().includes(username), `page shows the signed-in user (${username})`);

// 3. logout (POST + Origin) → IdP end-session → /login?loggedOut=1
const out = await follow(`${APP_URL}/auth/logout`, {
  method: "POST",
  headers: { origin: APP_URL },
});
assert(
  out.url.startsWith(`${APP_URL}/login?loggedOut=1`),
  `logout ends at /login?loggedOut=1 (${out.url})`,
);
const after = await follow(`${APP_URL}/`);
assert(after.url.includes("/idp/realms/"), "after logout, / requires login again");

console.log(`\nOIDC smoke test passed for "${username}".`);
