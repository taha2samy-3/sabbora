// Teams (P2.7) with TEAMS_ENABLED off, as in CI: nobody may frame the app, the tab pages are gone.
import { expect, test } from "@playwright/test";

test("without Teams the app can't be framed and the Teams pages don't exist", async ({
  request,
}) => {
  // an answer of ours, not a redirect (/login goes on to the IdP, which sets its own headers)
  const page = await request.get("/api/health");
  expect(page.headers()["x-frame-options"]).toBe("DENY");
  expect(page.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
  for (const path of ["/teams/tab", "/teams/config", "/teams/auth-start"])
    expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(404);
  // the tab trades a code for a session only when Teams is on
  const res = await request.post("/api/teams/session", {
    headers: { origin: new URL(page.url()).origin },
    data: { code: "x".repeat(20) },
  });
  expect(res.status()).toBe(404);
});
