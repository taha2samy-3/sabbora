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

test("deleting a folder moves its whole tree to Trash, and Restore brings it back", async ({
  page,
}) => {
  await loginAs(page, "dave");
  const home = page.url();
  const top = await folder(page, "Tree Top");
  const sub = await folder(page, "Tree Sub");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await page.goto(home);
  // board → Sub, Sub → Top: Top holds a folder that holds a board
  await page
    .getByTestId("drag-scene")
    .first()
    .dragTo(page.locator(`[data-drop-target="${sub}"]`));
  await expect.poll(() => sql(`select collection_id from scenes where id='${sceneId}'`)).toBe(sub);
  await page
    .getByTestId("drag-collection")
    .filter({ hasText: "Tree Sub" })
    .dragTo(page.locator(`[data-drop-target="${top}"]`));
  await expect.poll(() => sql(`select parent_id from collections where id='${sub}'`)).toBe(top);

  // delete the non-empty folder from the dashboard (plan 0004 B1: it used to refuse)
  page.once("dialog", (d) => void d.accept());
  const card = page.getByTestId("drag-collection").filter({ hasText: "Tree Top" });
  await card.getByLabel("Folder actions").click();
  await card.getByRole("button", { name: "Delete folder" }).click();
  await expect(page.getByTestId("drag-collection").filter({ hasText: "Tree Top" })).toHaveCount(0);
  await expect
    .poll(() =>
      sql(
        `select count(distinct deleted_at) || ':' || count(*) from (select deleted_at from collections where id in ('${top}','${sub}') union all select deleted_at from scenes where id='${sceneId}') t where deleted_at is not null`,
      ),
    )
    .toBe("1:3");

  // Trash lists the folder once (not its contents), and Restore brings the whole tree back
  const spaceId = new URL(home).pathname.split("/").pop() ?? "";
  const trash = (await (await page.request.get(`/api/spaces/${spaceId}/trash`)).json()) as {
    boards: { id: string }[];
    folders: { id: string }[];
  };
  expect(trash.folders.map((f) => f.id)).toContain(top);
  expect(trash.folders.map((f) => f.id)).not.toContain(sub);
  expect(trash.boards.map((b) => b.id)).not.toContain(sceneId);
  const res = await page.request.post(`/api/trash/folder/${top}`, {
    headers: { origin: new URL(home).origin },
  });
  expect(res.status()).toBe(200);
  expect(
    sql(
      `select count(*) from (select deleted_at from collections where id in ('${top}','${sub}') union all select deleted_at from scenes where id='${sceneId}') t where deleted_at is null`,
    ),
  ).toBe("3");
});
