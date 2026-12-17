// Phase 2 links (P2.6): /s/<id>?el= deep links, [[board]] and @person completion in Markdown.
import { type Browser, expect, type Page, test } from "@playwright/test";
import { loginAs, sql } from "./helpers.ts";

async function as(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginAs(page, user);
  return { page, close: () => ctx.close() };
}

async function newBoard(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

const rect = (id: string, x: number, y: number) => ({
  id,
  type: "rectangle",
  x,
  y,
  width: 120,
  height: 80,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: 1,
  version: 2,
  versionNonce: 7,
  isDeleted: false,
  boundElements: null,
  updated: 1,
  link: null,
  locked: false,
  index: "a0",
});

test("a deep link opens the board on the object and flashes it", async ({ page, browser }) => {
  await loginAs(page, "alice");
  const sceneId = await newBoard(page);
  const res = await page.request.put(`/api/scenes/${sceneId}`, {
    headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
    data: { baseVersion: 1, elements: [rect("near", 0, 0), rect("far", 4000, 3000)], appState: {} },
  });
  expect(res.status()).toBe(200);

  await page.goto(`/s/${sceneId}?el=far`);
  const flash = page.getByTestId("element-flash");
  await expect(flash).toHaveAttribute("data-element-id", "far");
  // the ring sits inside the viewport: the board scrolled to the far object
  await expect
    .poll(async () => {
      const box = await flash.boundingBox();
      const vp = page.viewportSize();
      return !!box && !!vp && box.x > 0 && box.y > 0 && box.x < vp.width && box.y < vp.height;
    })
    .toBe(true);
  await expect(flash).toHaveCount(0, { timeout: 5_000 }); // and it fades away

  // signed out, the deep link survives the trip through login
  const ctx = await browser.newContext();
  const anon = await ctx.request.get(`/s/${sceneId}?el=far`, { maxRedirects: 0 });
  expect(anon.headers().location).toContain(
    `returnTo=${encodeURIComponent(`/s/${sceneId}?el=far`)}`,
  );
  await ctx.close();
});

test("[[ completes to a board link, @ to a person, only what you may open", async ({
  page,
  browser,
}) => {
  const bob = await as(browser, "bob"); // bob must have signed in once to be found
  const dave = await as(browser, "dave");
  await loginAs(page, "alice");
  const target = await newBoard(page);
  const title = `Roadmap ${Date.now()}`;
  sql(`update scenes set title='${title}' where id='${target}'`);
  const sceneId = await newBoard(page);

  // dave can't see alice's private board, so the search never offers it
  const daveSees = await dave.page.request.get(
    `/api/search/targets?kind=board&q=${encodeURIComponent(title)}`,
  );
  expect(((await daveSees.json()) as { results: unknown[] }).results).toEqual([]);
  await dave.close();

  await expect(page.getByTestId("toolbar-markdown")).toBeAttached();
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(400, 300);
  const src = page.getByTestId("markdown-source");
  await expect(src).toBeFocused();
  await page.keyboard.type("See [[Roadmap");
  const option = page.locator(".cm-tooltip-autocomplete li").filter({ hasText: title });
  await expect(option).toBeVisible();
  await option.click(); // the list keeps focus in the editor (mousedown doesn't blur it)
  await expect(src).toContainText(`[${title}](/s/${target})`);

  await page.keyboard.type(" ask @Bob");
  const bobOption = page.locator(".cm-tooltip-autocomplete li").filter({ hasText: "Bob Designer" });
  await expect(bobOption).toBeVisible();
  await bobOption.click();
  await expect(src).toContainText("[@Bob Designer](/u/usr_");

  // Esc closes the list first, a second Esc finishes the block
  await page.keyboard.type(" @");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(src).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(src).toHaveCount(0);
  await expect
    .poll(
      () =>
        sql(
          `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->'customData'->>'source' like '%(/s/${target})%'`,
        ),
      { timeout: 20_000 },
    )
    .toBe("1");

  // the mention leads to the person
  const bobId = sql("select id from users where email like 'bob%'");
  await page.goto(`/u/${bobId}`);
  await expect(page.getByTestId("person-page")).toContainText("Bob Designer");
  await bob.close();
});
