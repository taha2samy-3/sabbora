// Smoke test (P0.9): root bootstrap → password → TOTP enrollment → TOTP login → replay rejected.
// Drives the real server-action forms without JavaScript (progressive enhancement).
// Usage (from repo root): node apps/web/scripts/smoke/root-login.ts
// WARNING: resets the root account (runs the root:reset CLI). Dev only.
import { execFileSync } from "node:child_process";
import { Secret, TOTP } from "otpauth";

const APP_URL = (process.env.APP_URL ?? "http://sabbora.localhost").replace(/\/$/, "");
const ROOT_EMAIL = process.env.ROOT_EMAIL ?? "root@sabbora.localhost";
const PASSWORD = `smoke-${Math.random().toString(36).slice(2)}-pass`;

let jar = new Map<string, string>();
async function go(url: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    ...init,
    redirect: "manual",
    headers: {
      ...(init.headers as Record<string, string>),
      cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
    },
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair = ""] = c.split(";");
    const i = pair.indexOf("=");
    const [name, value] = [pair.slice(0, i).trim(), pair.slice(i + 1).trim()];
    if (!value || /max-age=0/i.test(c)) jar.delete(name);
    else jar.set(name, value);
  }
  return res;
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${msg}`);
    process.exit(1);
  }
  console.log(`✓ ${msg}`);
}
const decode = (s: string) =>
  s.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#x27;", "'");

/** Submits the first form on `pageUrl` with `fields`, keeping Next's hidden $ACTION_* inputs. */
async function submit(pageUrl: string, fields: Record<string, string>) {
  const html = await (await go(pageUrl)).text();
  const form = new FormData();
  for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const name = m[0].match(/name="([^"]+)"/)?.[1];
    const value = m[0].match(/value="([^"]*)"/)?.[1] ?? "";
    if (name) form.append(decode(name), decode(value));
  }
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const res = await go(pageUrl, { method: "POST", body: form, headers: { origin: APP_URL } });
  return {
    res,
    location: res.headers.get("location"),
    body: res.status === 200 ? await res.text() : "",
  };
}
const totpCode = (secret: string, at = Date.now()) =>
  new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate({
    timestamp: at,
  });

// 1. reset root via the CLI → fresh setup link
const cli = execFileSync("pnpm", ["--filter", "@sabbora/web", "--silent", "cli", "root:reset"], {
  encoding: "utf8",
});
const setupUrl = cli.match(/(https?:\/\/\S+\/setup\?token=\S+)/)?.[1];
assert(setupUrl, "root:reset CLI printed a setup link");

// 2. set the password
const setup = await submit(setupUrl, { password: PASSWORD, confirm: PASSWORD });
assert(setup.location?.includes("/root/login?setup=1"), `password set → ${setup.location}`);
assert(
  (await go(setupUrl)).status === 200 &&
    !(await (await go(setupUrl)).text()).includes('name="password"'),
  "setup link is single-use",
);

// 3. first login → TOTP enrollment
const first = await submit(`${APP_URL}/root/login`, {
  email: ROOT_EMAIL,
  password: PASSWORD,
  code: "",
});
assert(
  first.location?.endsWith("/root/totp"),
  `first login requires TOTP enrollment → ${first.location}`,
);
assert(
  (await go(`${APP_URL}/root`)).headers.get("location")?.endsWith("/root/totp"),
  "root console blocked until TOTP is enrolled",
);
const totpHtml = await (await go(`${APP_URL}/root/totp`)).text();
const secret = totpHtml.match(/<code[^>]*>([A-Z2-7]{16,})<\/code>/)?.[1];
assert(secret, "TOTP secret shown");
const enroll = await submit(`${APP_URL}/root/totp`, { code: totpCode(secret) });
assert(enroll.location?.endsWith("/root"), `TOTP confirmed → ${enroll.location}`);
const consoleHtml = await (await go(`${APP_URL}/root`)).text();
assert(consoleHtml.includes("Audit log"), "root console is visible");

// 4. logout, then wrong password / replayed code / fresh code
await go(`${APP_URL}/auth/logout`, { method: "POST", headers: { origin: APP_URL } });
jar = new Map();
const bad = await submit(`${APP_URL}/root/login`, {
  email: ROOT_EMAIL,
  password: "wrong-password!!",
  code: totpCode(secret),
});
assert(
  !bad.location && bad.body.includes("Invalid email, password or code"),
  "wrong password rejected",
);
const replay = await submit(`${APP_URL}/root/login`, {
  email: ROOT_EMAIL,
  password: PASSWORD,
  code: totpCode(secret),
});
assert(!replay.location, "replayed TOTP code (same time-step) rejected");

const wait = 30_000 - (Date.now() % 30_000) + 1_000;
console.log(`… waiting ${Math.round(wait / 1000)}s for the next TOTP time-step`);
await new Promise((r) => setTimeout(r, wait));
const ok = await submit(`${APP_URL}/root/login`, {
  email: ROOT_EMAIL,
  password: PASSWORD,
  code: totpCode(secret),
});
assert(ok.location?.endsWith("/root"), `password + fresh TOTP code → ${ok.location}`);

console.log(
  "\nRoot smoke test passed. (The root password is now a random value — run `mise run root:reset` to set your own.)",
);
