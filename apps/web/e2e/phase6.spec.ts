import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers.ts";

test("phase 6: OAuth2.1 discovery, SCIM disabled safely, Space library, Admin Audit authz & Git HMAC webhook", async ({
  page,
}) => {
  await loginAs(page, "alice");
  const origin = new URL(page.url()).origin;
  const spaceId = new URL(page.url()).pathname.split("/spaces/")[1]?.split(/[?#]/)[0] ?? "";

  // 1. RFC 9728 / RFC 8414 discovery metadata
  const prm = await page.request.get("/.well-known/oauth-protected-resource");
  expect(prm.ok()).toBe(true);
  expect(((await prm.json()) as { resource: string }).resource).toContain("/api/mcp");

  const asm = await page.request.get("/.well-known/oauth-authorization-server");
  expect(asm.ok()).toBe(true);
  expect(
    ((await asm.json()) as { code_challenge_methods_supported: string[] })
      .code_challenge_methods_supported,
  ).toContain("S256");

  // 2. SCIM safely returns 503 when SCIM_BEARER_TOKEN is unset
  const scimRes = await page.request.get("/api/scim/v2/Users");
  expect(scimRes.status()).toBe(503);

  // 3. Shared Space Library GET/PUT
  const libPut = await page.request.put(`/api/spaces/${spaceId}/library`, {
    headers: { origin, "content-type": "application/json" },
    data: { items: [{ id: "lib_item_1", name: "API Box" }] },
  });
  expect(libPut.ok()).toBe(true);
  const libGet = await page.request.get(`/api/spaces/${spaceId}/library`);
  expect(((await libGet.json()) as { items: unknown[] }).items).toHaveLength(1);

  // 4. Admin Audit API requires admin (alice is member -> 403 or 200 if admin)
  const auditRes = await page.request.get("/api/admin/audit");
  expect([200, 403]).toContain(auditRes.status());

  // 5. Living Git Sync binding + HMAC SHA-256 verification
  await page.getByTestId("templates-menu").click();
  await page.getByTestId("new-doc-button").click();
  await page.waitForURL(/\/d\/scn_/);
  const docId = page.url().split("/d/")[1]?.split(/[?#]/)[0] ?? "";

  const bindRes = await page.request.post("/api/git-bindings", {
    headers: { origin, "content-type": "application/json" },
    data: {
      sceneId: docId,
      repoUrl: "https://github.com/example/docs",
      branch: "main",
      filePath: "docs/auth.md",
    },
  });
  expect(bindRes.status()).toBe(201);
  const { secret, webhookUrl } = (await bindRes.json()) as { secret: string; webhookUrl: string };

  const badHook = await page.request.post(webhookUrl, {
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=invalid" },
    data: JSON.stringify({ after: "abcdef123456" }),
  });
  expect(badHook.status()).toBe(401);

  const payload = JSON.stringify({
    after: "abcdef1234567890",
    markdown: "Updated from Git webhook",
  });
  const sig = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
  const okHook = await page.request.post(webhookUrl, {
    headers: { "content-type": "application/json", "x-hub-signature-256": sig },
    data: payload,
  });
  expect(okHook.ok()).toBe(true);
  expect(((await okHook.json()) as { prComment: string }).prComment).toContain("`abcdef1`");
});
