import { expect, test } from "@playwright/test";
import { loginAs, sql } from "./helpers.ts";

test("docs foundation: create doc, edit Arabic/properties, embed board, graph, bases views", async ({
  page,
}) => {
  await loginAs(page, "alice");

  // Create a target board first
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const boardId = page.url().split("/s/")[1]?.split(/[?#]/)[0] ?? "";
  expect(boardId).toMatch(/^scn_/);

  // Create a Doc beside it
  await page.goto("/");
  await page.getByTestId("templates-menu").click();
  await page.getByTestId("new-doc-button").click();
  await page.waitForURL(/\/d\/scn_/);
  const docId = page.url().split("/d/")[1]?.split(/[?#]/)[0] ?? "";
  await expect(page.getByTestId("doc-properties-bar")).toBeVisible();
  await expect(page.getByTestId("doc-preview")).toBeVisible();

  // Verify Properties + Transclusion embed card renders securely
  await page.getByTestId("markdown-source").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(
    `# شرح الـ BFF\n\nالـ Keycloak بيرجع code مؤقت.\n\n## تفاصيل\n\nمحتوى قابل للطي.\n\n![[board:${boardId}]]\n`,
  );
  await expect(page.getByTestId("embed-card-board")).toBeVisible();

  // Wait for autosave
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  // Foldable headings toggle inside DocPreview
  await expect(page.getByTestId("collapse-all-headings")).toBeVisible();
  await page.getByTestId("collapse-all-headings").click();
  await expect(page.getByTestId("expand-all-headings")).toBeVisible();
  await page.getByTestId("expand-all-headings").click();

  // Bookmark the doc and verify it appears in the dashboard Pinned strip
  await page.getByTestId("bookmark-button").click();
  await expect(page.getByTestId("bookmark-button")).toHaveAttribute("aria-pressed", "true");

  // Check Global Knowledge Graph page loads
  await page.goto("/graph");
  await expect(page.getByTestId("global-graph-svg")).toBeVisible();

  // Check Bases view switcher & Bookmarks strip on dashboard
  await page.goto("/");
  await expect(page.getByTestId("bookmarks-strip")).toBeVisible();
  await expect(page.getByTestId("bases-view-switcher")).toBeVisible();
  await page.getByTestId("bases-view-switcher").getByRole("button", { name: "Table" }).click();
  await expect(page.getByTestId("bases-table")).toBeVisible();
  await page.getByTestId("bases-view-switcher").getByRole("button", { name: "Kanban" }).click();
  await expect(page.getByTestId("bases-kanban")).toBeVisible();

  // Create a Doc from the ADR template and confirm properties are populated
  await page.getByTestId("templates-menu").click();
  await page.getByTestId("open-templates-modal").click();
  await page.getByTestId("templates-tab-doc").click();
  await page.getByTestId("template-adr").click();
  await page.waitForURL(/\/d\/scn_/);
  await expect(page.getByTestId("doc-properties-bar")).toBeVisible();
  await expect(page.getByTestId("doc-preview")).toContainText("Alternatives Considered");

  // Open Split View (Doc | Canvas) directly on the board with the doc paired via ?doc=
  await page.goto(`/s/${boardId}?doc=${docId}`);
  await expect(page.getByTestId("split-doc-pane")).toBeVisible();
});

test("notifications: mentioning a collaborator in a doc notifies them in the bell", async ({
  page,
  browser,
}) => {
  // Ensure bob exists and get his user id
  const bobCtx = await browser.newContext();
  const bobPage = await bobCtx.newPage();
  await loginAs(bobPage, "bob");
  const bobId = sql("select id from users where email = 'bob@sabbora.localhost'");
  expect(bobId).toMatch(/^usr_/);

  await loginAs(page, "alice");
  await page.getByTestId("templates-menu").click();
  await page.getByTestId("new-doc-button").click();
  await page.waitForURL(/\/d\/scn_/);
  const docId = page.url().split("/d/")[1]?.split(/[?#]/)[0] ?? "";

  // Share the doc with bob so he is authorized to see the mention notification
  await page.request.post(`/api/shares/scene/${docId}`, {
    headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
    data: { action: "set", principalType: "user", principalId: bobId, role: "viewer" },
  });

  // Save a mention link in the doc via API (same path the editor uses)
  const putRes = await page.request.put(`/api/docs/${docId}`, {
    headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
    data: {
      title: "Mention Doc",
      docMd: `Please review [@Bob](/u/${bobId})`,
      properties: { status: "in-review", tags: ["review"] },
    },
  });
  expect(putRes.ok()).toBe(true);

  await bobPage.goto("/");
  await expect(bobPage.getByTestId("notification-badge")).toBeVisible({ timeout: 10_000 });
  await bobPage.getByTestId("notification-bell").click();
  await expect(bobPage.getByTestId("notification-panel")).toContainText("Mention Doc");
  await bobCtx.close();
});
