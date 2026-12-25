// Dashboard drag and drop: boards and folders into folders, and back out through the breadcrumb.
import { expect, type Page, test } from "@playwright/test";
import { loginAs, sql } from "./helpers.ts";

async function folder(page: Page, name: string) {
  await page.getByTestId("templates-menu").click();
  await page.getByText("New folder").click();
  await page.getByPlaceholder("Folder name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("link", { name }).first()).toBeVisible();
  return sql(`select id from collections where name='${name}' order by created_at desc limit 1`);
}

test("drag and drop: board into a folder, folder into a folder, and back out", async ({ page }) => {
  await loginAs(page, "dave");
  const home = page.url();
  const a = await folder(page, "Drag A");
  const b = await folder(page, "Drag B");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await page.goto(home);

  // board → folder A
  await page
    .getByTestId("drag-scene")
    .first()
    .dragTo(page.locator(`[data-drop-target="${a}"]`));
  await expect.poll(() => sql(`select collection_id from scenes where id='${sceneId}'`)).toBe(a);
  await expect(page.locator(`a[href="/s/${sceneId}"]`)).toHaveCount(0);

  // folder B → folder A
  await page
    .getByTestId("drag-collection")
    .filter({ hasText: "Drag B" })
    .dragTo(page.locator(`[data-drop-target="${a}"]`));
  await expect.poll(() => sql(`select parent_id from collections where id='${b}'`)).toBe(a);

  // inside A: drag B out to the top through the breadcrumb
  await page.goto(home.replace(/\?.*/, "") + `?folder=${a}`);
  await page
    .getByTestId("drag-collection")
    .filter({ hasText: "Drag B" })
    .dragTo(page.locator('[data-drop-target="top"]'));
  await expect
    .poll(() => sql(`select coalesce(parent_id,'') from collections where id='${b}'`))
    .toBe("");
  // the list refreshes after a move: drag only once it shows B gone, or the drop is lost
  await expect(page.getByTestId("drag-collection").filter({ hasText: "Drag B" })).toHaveCount(0);
  // and the board back out as well
  await page.getByTestId("drag-scene").first().dragTo(page.locator('[data-drop-target="top"]'));
  await expect
    .poll(() => sql(`select coalesce(collection_id,'') from scenes where id='${sceneId}'`))
    .toBe("");
  expect(
    sql(
      `select count(*) from audit_logs where action in ('scene.moved','collection.moved') and target_id in ('${sceneId}','${b}')`,
    ),
  ).toBe("4");
});
