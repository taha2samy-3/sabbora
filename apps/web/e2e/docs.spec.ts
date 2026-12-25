import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers.ts";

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
  await page.getByTestId("new-doc-button").click();
  await page.waitForURL(/\/d\/scn_/);
  await expect(page.getByTestId("doc-properties-bar")).toBeVisible();
  await expect(page.getByTestId("doc-preview")).toBeVisible();

  // Verify Properties + Transclusion embed card renders securely
  await page.getByTestId("markdown-source").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(
    `# شرح الـ BFF\n\nالـ Keycloak بيرجع code مؤقت.\n\n![[board:${boardId}]]\n`,
  );
  await expect(page.getByTestId("embed-card-board")).toBeVisible();

  // Wait for autosave
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  // Check Global Knowledge Graph page loads
  await page.goto("/graph");
  await expect(page.getByTestId("global-graph-svg")).toBeVisible();

  // Check Bases view switcher works on dashboard
  await page.goto("/");
  await expect(page.getByTestId("bases-view-switcher")).toBeVisible();
  await page.getByTestId("bases-view-switcher").getByRole("button", { name: "Table" }).click();
  await expect(page.getByTestId("bases-table")).toBeVisible();
  await page.getByTestId("bases-view-switcher").getByRole("button", { name: "Kanban" }).click();
  await expect(page.getByTestId("bases-kanban")).toBeVisible();
});
