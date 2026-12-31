// Phase 2 sharing (spec 04 §6): people, groups, folders, general access, share links.
import { type Browser, expect, type Page, test } from "@playwright/test";
import { ensureKeycloakGroup, loginAs, sql } from "./helpers.ts";

async function as(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginAs(page, user);
  return { page, close: () => ctx.close() };
}

async function newBoard(page: Page) {
  if (!/\/spaces\//.test(page.url())) await page.goto("/");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

/** Share from the open dialog with a person or group found by `search`. */
async function shareWith(page: Page, search: string, pick: RegExp, role: string) {
  const dialog = page.getByTestId("share-dialog");
  await dialog.getByTestId("share-search").fill(search);
  await dialog.getByRole("button", { name: pick }).first().click();
  await dialog.getByLabel("Access for the new person or group").selectOption({ label: role });
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(dialog.getByTestId("share-entry").filter({ hasText: pick })).toBeVisible();
}

const save = (page: Page, sceneId: string) =>
  page.request.put(`/api/scenes/${sceneId}`, {
    headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
    data: { baseVersion: 999, elements: [], appState: {} },
  });

test("share a board with a person: view only, listed in Shared with me, then removed", async ({
  page,
  browser,
}) => {
  const bob = await as(browser, "bob"); // bob must have signed in once to be found
  await loginAs(page, "alice");
  const sceneId = await newBoard(page);

  await page.getByTestId("share-button").click();
  await shareWith(page, "bob", /Bob/i, "Can view");
  await page.getByTestId("share-dialog").getByRole("button", { name: "Done" }).click();

  await bob.page.goto("/shared");
  await expect(bob.page.getByTestId("shared-board").first()).toBeVisible();
  await bob.page.goto(`/s/${sceneId}`);
  await expect(bob.page.getByTestId("role-badge")).toHaveText("View only");
  await expect(bob.page.getByTestId("share-button")).toHaveCount(0);
  // the server refuses a viewer's save, whatever the UI shows
  expect((await save(bob.page, sceneId)).status()).toBe(403);

  // removing the share takes the board away
  await page.getByTestId("share-button").click();
  await page.getByRole("button", { name: /Remove Bob/i }).click();
  await expect(
    page.getByTestId("share-dialog").getByTestId("share-entry").filter({ hasText: /Bob/i }),
  ).toHaveCount(0);
  expect((await bob.page.goto(`/s/${sceneId}`))?.status()).toBe(404);
  await bob.close();
});

test("IdP groups: share with a directory group; local groups can contain it", async ({
  page,
  browser,
}) => {
  // carol is in the IdP group "eng". On CI, Keycloak sometimes issues her tokens with no `groups`
  // claim for the whole run (stored claim `[]`, also on a second sign-in); our sync then rightly
  // mirrors "no groups". This test is about our sync, so if that happens we ask Keycloak itself
  // (kcadm), restore the membership if it was lost, report it, and sign in again.
  const storedClaim = () =>
    sql(
      "select coalesce(string_agg(i.groups::text, ' | '), '<no identity>') from identities i join users u on u.id=i.user_id where u.email like 'carol%'",
    );
  let carol = await as(browser, "carol");
  if (storedClaim() === "[]") {
    console.warn(`IdP sent carol without a groups claim; ${ensureKeycloakGroup("carol", "eng")}`);
    await carol.close();
    carol = await as(browser, "carol");
  }
  // Polled, and on failure reports the groups claim stored at login, so a flake (seen only on
  // main CI) tells us whether the IdP sent no "eng" or the sync did not write it.
  await expect
    .poll(
      () =>
        sql(
          "select count(*) from group_members m join groups g on g.id=m.group_id join users u on u.id=m.member_id where g.external_id='eng' and u.email like 'carol%'",
        ),
      {
        timeout: 10_000,
        message: `carol's IdP group "eng" membership; stored claims: ${storedClaim()}`,
      },
    )
    .toBe("1");

  await loginAs(page, "alice");
  const sceneId = await newBoard(page);
  await page.getByTestId("share-button").click();
  await shareWith(page, "eng", /\beng\b/, "Can comment");
  await page.getByTestId("share-dialog").getByRole("button", { name: "Done" }).click();

  // commenter: reads, writes notes, cannot change the drawing
  await carol.page.goto(`/s/${sceneId}`);
  await expect(carol.page.getByTestId("role-badge")).toHaveText("Can comment");
  expect((await save(carol.page, sceneId)).status()).toBe(403);
  const note = await carol.page.request.post(`/api/scenes/${sceneId}/notes`, {
    headers: { origin: new URL(carol.page.url()).origin, "content-type": "application/json" },
    data: { body: "a comment from carol", elementIds: [] },
  });
  expect(note.status()).toBe(201);

  // a local group made by alice that holds the IdP group "eng"
  const board2 = await newBoard(page);
  await page.goto("/groups");
  await page.getByLabel("Group name").fill("Launch squad");
  await page.getByRole("button", { name: "Create group" }).click();
  await page.waitForURL(/\/groups\/grp_/);
  await page.getByTestId("member-search").fill("eng");
  await page
    .getByRole("button", { name: /\beng\b/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByTestId("group-member").filter({ hasText: "eng" })).toBeVisible();

  await page.goto(`/s/${board2}`);
  await page.getByTestId("share-button").click();
  await shareWith(page, "Launch", /Launch squad/, "Can edit");
  // "Who has access" expands the groups: carol gets edit through Launch squad ⊃ eng
  await page.getByRole("button", { name: "Who has access" }).click();
  await expect(page.getByTestId("who-has-access")).toContainText(/Carol/i);
  await page.getByTestId("share-dialog").getByRole("button", { name: "Done" }).click();

  await carol.page.goto(`/s/${board2}`);
  await expect(carol.page.getByTestId("role-badge")).toHaveCount(0);
  await expect(carol.page.getByTestId("save-status")).toHaveText("Saved");
  await carol.close();
});

test("folder shares are inherited by every board inside, also new ones", async ({
  page,
  browser,
}) => {
  const bob = await as(browser, "bob");
  await loginAs(page, "dave");
  await page.getByTestId("templates-menu").click();
  await page.getByText("New folder").click();
  await page.getByPlaceholder("Folder name").fill("Architecture");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("link", { name: "Architecture" }).click();
  await page.waitForURL(/folder=col_/);
  const folderUrl = page.url();

  // share the folder from its card in the parent
  await page.goto(folderUrl.replace(/\?folder=.*/, ""));
  await page.getByLabel("Folder actions").first().click();
  await page.getByRole("button", { name: "Share folder" }).click();
  await shareWith(page, "bob", /Bob/i, "Can edit");
  await page.getByTestId("share-dialog").getByRole("button", { name: "Done" }).click();

  // a board made after the share is still Bob's to edit
  await page.goto(folderUrl);
  const sceneId = await newBoard(page);
  await bob.page.goto("/shared");
  await bob.page.getByRole("link", { name: /Architecture/ }).click();
  await expect(bob.page.getByRole("link", { name: "Untitled board" }).first()).toBeVisible();
  await bob.page.goto(`/s/${sceneId}`);
  await expect(bob.page.getByTestId("role-badge")).toHaveCount(0);
  // inherited access shows in the board's dialog, and it cannot be changed there
  await page.getByTestId("share-button").click();
  await expect(page.getByTestId("share-dialog")).toContainText("Inherited");
  await expect(page.getByLabel(/Access for Bob/i)).toHaveCount(0);
  await bob.close();
});

test("general access and share links (signed-in only, capped, revocable)", async ({
  page,
  browser,
}) => {
  await loginAs(page, "bob");
  const sceneId = await newBoard(page);
  const carol = await as(browser, "carol");
  expect((await carol.page.goto(`/s/${sceneId}`))?.status()).toBe(404);

  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  // the instance policy caps "everyone" at comment: edit is not offered
  await expect(dialog.getByTestId("general-access").locator("option")).toHaveText([
    "Only people added",
    "Everyone in the company can view",
    "Everyone in the company can comment",
  ]);
  await dialog.getByTestId("general-access").selectOption("viewer");
  // the select saves in the background: retry until the new access is stored
  await expect
    .poll(async () => (await carol.page.goto(`/s/${sceneId}`))?.status(), { timeout: 10_000 })
    .toBe(200);
  await expect(carol.page.getByTestId("role-badge")).toHaveText("View only");
  await dialog.getByTestId("general-access").selectOption("restricted");

  // a link: whoever opens it while signed in gets its role until it is turned off
  await dialog.getByLabel("Link access").selectOption("commenter");
  await dialog.getByRole("button", { name: "Create link" }).click();
  const url = await dialog.getByTestId("share-link-url").inputValue();
  expect(url).toMatch(/\/join\/[\w-]{20,}$/);
  const dave = await as(browser, "dave");
  await dave.page.goto(new URL(url).pathname);
  await dave.page.waitForURL(`**/s/${sceneId}`);
  await expect(dave.page.getByTestId("role-badge")).toHaveText("Can comment");
  // links need a sign-in: a fresh browser goes to the login page
  const anon = await browser.newContext();
  const anonPage = await anon.newPage();
  await anonPage.goto(new URL(url).pathname);
  await expect(anonPage.locator("#username")).toBeVisible();
  await anon.close();

  await dialog.getByRole("button", { name: "Turn off" }).click();
  await expect(dialog.getByRole("button", { name: "Turn off" })).toHaveCount(0);
  expect((await dave.page.goto(`/s/${sceneId}`))?.status()).toBe(404);
  expect((await dave.page.goto(new URL(url).pathname))?.status()).toBe(410);
  expect(
    sql(
      `select count(*) from audit_logs where action='share_link.revoked' and target_id='${sceneId}'`,
    ),
  ).toBe("1");
  await carol.close();
  await dave.close();
});

test("only owners and editors share; editors cannot give full access", async ({
  page,
  browser,
}) => {
  await loginAs(page, "carol");
  const sceneId = await newBoard(page);
  await page.getByTestId("share-button").click();
  await shareWith(page, "bob", /Bob/i, "Can edit");
  const bob = await as(browser, "bob");
  const post = (body: unknown) =>
    bob.page.request.post(`/api/shares/scene/${sceneId}`, {
      headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
      data: body,
    });
  await bob.page.goto(`/s/${sceneId}`);
  const daveId = sql("select id from users where email like 'dave%'");
  expect(
    (
      await post({ action: "set", principalType: "user", principalId: daveId, role: "owner" })
    ).status(),
  ).toBe(403);
  expect(
    (
      await post({ action: "set", principalType: "user", principalId: daveId, role: "editor" })
    ).status(),
  ).toBe(200);
  await bob.close();
});
