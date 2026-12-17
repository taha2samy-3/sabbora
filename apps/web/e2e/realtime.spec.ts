// Phase 2 realtime (P2.1–P2.2, ADR 0031): live edits, presence, soft locks, live permissions.
import { type Browser, expect, type Page, test } from "@playwright/test";
import { io } from "socket.io-client";
import { loginAs, sql } from "./helpers.ts";

async function as(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginAs(page, user);
  return { page, close: () => ctx.close() };
}

const idOf = (email: string) => sql(`select id from users where email = '${email}'`);

/** Owner shares the open board with someone through the API (the dialog has its own tests). */
const share = (owner: Page, sceneId: string, userId: string, role: string | null) =>
  owner.request
    .post(`/api/shares/scene/${sceneId}`, {
      headers: { origin: new URL(owner.url()).origin, "content-type": "application/json" },
      data: { action: "set", principalType: "user", principalId: userId, role },
    })
    .then((r) => expect(r.status()).toBe(200));

/** Selects everything on the board; true when something got selected. */
async function hasElements(page: Page) {
  await page.locator(".excalidraw__canvas.interactive").click({ position: { x: 700, y: 820 } });
  await page.keyboard.press("Control+a");
  const some = await page.getByText("Stroke", { exact: true }).isVisible();
  await page.keyboard.press("Escape");
  return some;
}

async function openBoard(page: Page, sceneId: string) {
  await page.goto(`/s/${sceneId}`);
  await expect(
    page.getByTestId("toolbar-markdown").or(page.getByTestId("role-badge")),
  ).toBeAttached();
}

test("two editors: shapes appear live, presence shows, nothing is lost on save", async ({
  page,
  browser,
}) => {
  const bob = await as(browser, "bob");
  await loginAs(page, "alice");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await share(page, sceneId, idOf("bob@sabbora.localhost"), "editor");

  await openBoard(bob.page, sceneId);
  await openBoard(page, sceneId);
  await expect(page.getByTestId("presence")).toContainText("B");
  await expect(bob.page.getByTestId("presence")).toContainText("A");
  expect(await hasElements(bob.page)).toBe(false);

  // alice draws: bob sees it without reloading
  await page.getByTitle(/Rectangle/).click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(560, 420, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => hasElements(bob.page), { timeout: 10_000 }).toBe(true);

  // bob draws at the same time: both shapes are saved (the server merges the two saves)
  await bob.page.getByTitle(/Ellipse/).click();
  await bob.page.mouse.move(700, 300);
  await bob.page.mouse.down();
  await bob.page.mouse.move(820, 400, { steps: 5 });
  await bob.page.mouse.up();
  await expect
    .poll(
      () =>
        sql(
          `select string_agg(e->>'type', ',' order by e->>'type') from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}'`,
        ),
      { timeout: 20_000 },
    )
    .toBe("ellipse,rectangle");
  await bob.close();
  await expect(page.getByTestId("presence")).toHaveCount(0);
});

test("permissions apply live: editor → viewer → removed", async ({ page, browser }) => {
  const bob = await as(browser, "bob");
  await loginAs(page, "alice");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const bobId = idOf("bob@sabbora.localhost");
  await share(page, sceneId, bobId, "editor");
  await openBoard(bob.page, sceneId);
  await expect(bob.page.getByTestId("role-badge")).toHaveCount(0);
  await expect(bob.page.getByTestId("presence")).toBeVisible();

  await share(page, sceneId, bobId, "viewer");
  await expect(bob.page.getByTestId("role-badge")).toHaveText("View only", { timeout: 5_000 });

  await share(page, sceneId, bobId, null);
  await expect(bob.page.getByTestId("access-removed")).toBeVisible({ timeout: 5_000 });
  await bob.close();
});

test("the socket refuses edits from a viewer and bad tickets", async ({
  page,
  browser,
  baseURL,
}) => {
  const carol = await as(browser, "carol");
  await loginAs(page, "alice");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await share(page, sceneId, idOf("carol@sabbora.localhost"), "viewer");
  await openBoard(carol.page, sceneId);
  const origin = new URL(carol.page.url()).origin;
  const res = await carol.page.request.post(`/api/scenes/${sceneId}/realtime`, {
    headers: { origin },
  });
  expect(res.status()).toBe(200);
  const { ticket } = (await res.json()) as { ticket: string };

  const connect = (auth: { ticket: string }) =>
    io(baseURL ?? origin, {
      path: "/socket.io",
      transports: ["websocket"],
      auth,
      extraHeaders: { origin },
      reconnection: false,
    });

  const viewer = connect({ ticket });
  await new Promise<void>((resolve, reject) => {
    viewer.on("connect", () => resolve());
    viewer.on("connect_error", reject);
  });
  const answer = await viewer.timeout(5_000).emitWithAck("sync", {
    elements: [{ id: "x", type: "rectangle", version: 1, versionNonce: 1 }],
  });
  expect(answer).toEqual({ error: "read-only" });
  viewer.close();

  // a forged ticket never connects
  const forged = connect({ ticket: `${ticket.split(".")[0]}.AAAA` });
  const error = await new Promise<string>((resolve) =>
    forged.on("connect_error", (e) => resolve(e.message)),
  );
  expect(error).toBe("bad ticket");
  forged.close();
  await carol.close();
});

test("a Markdown block being edited is locked for the others", async ({ page, browser }) => {
  const bob = await as(browser, "bob");
  await loginAs(page, "alice");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await share(page, sceneId, idOf("bob@sabbora.localhost"), "editor");
  await expect(page.getByTestId("toolbar-markdown")).toBeAttached();
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(500, 380);
  await page.getByTestId("markdown-source").fill("## Shared plan");
  await page.keyboard.press("Escape");
  await expect
    .poll(() =>
      sql(
        `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
      ),
    )
    .toBe("1");

  await openBoard(bob.page, sceneId);
  await expect(page.getByTestId("presence")).toBeVisible();
  // bob opens the block's editor
  await bob.page.locator(".excalidraw__canvas.interactive").click({ position: { x: 700, y: 820 } });
  await bob.page.keyboard.press("Control+a");
  await bob.page.keyboard.press("Enter");
  await expect(bob.page.getByTestId("markdown-source")).toBeVisible();

  // alice tries the same block: told who has it, no editor opens
  await page.locator(".excalidraw__canvas.interactive").click({ position: { x: 700, y: 820 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Bob Designer is editing this block/)).toBeVisible();
  await expect(page.getByTestId("markdown-source")).toHaveCount(0);

  // once bob is done, it opens for alice
  await bob.page.keyboard.press("Escape");
  await expect(bob.page.getByTestId("markdown-source")).toHaveCount(0);
  await expect
    .poll(async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Enter");
      return page.getByTestId("markdown-source").isVisible();
    })
    .toBe(true);
  await bob.close();
});
