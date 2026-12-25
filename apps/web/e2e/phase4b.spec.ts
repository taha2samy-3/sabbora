import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers.ts";

test("phase 4b: workshop timer/voting, layers panel, PPTX/drawio exports, and tokenized embed", async ({
  page,
  browser,
}) => {
  await loginAs(page, "alice");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const boardId = page.url().split("/s/")[1]?.split(/[?#]/)[0] ?? "";
  expect(boardId).toMatch(/^scn_/);

  // Workshop panel opens, timer starts, voting toggles
  await page.getByTestId("workshop-toggle").click();
  await expect(page.getByTestId("workshop-panel")).toBeVisible();
  await page.getByTestId("workshop-timer-toggle").click();
  await expect(page.getByTestId("workshop-timer-toggle")).toContainText("Pause");
  await page.getByTestId("workshop-voting-toggle").click();
  await expect(page.getByTestId("workshop-voting-toggle")).toContainText("End voting");

  // Layers tab renders inside unified sidebar
  await page.getByTestId("sidebar-toggle").click();
  await page.getByTestId("sidebar-tab-layers").click();
  await expect(page.getByTestId("layers-panel")).toBeVisible();

  // PPTX and .drawio exports return valid binaries/XML
  const pptxRes = await page.request.get(`/api/scenes/${boardId}/export/pptx`);
  expect(pptxRes.ok()).toBe(true);
  const pptxBytes = new Uint8Array(await pptxRes.body());
  expect(pptxBytes[0]).toBe(0x50); // 'P'
  expect(pptxBytes[1]).toBe(0x4b); // 'K'

  const drawioRes = await page.request.get(`/api/scenes/${boardId}/export/drawio`);
  expect(drawioRes.ok()).toBe(true);
  expect(await drawioRes.text()).toContain("<mxfile");

  // Tokenized /embed/[token] renders read-only WITHOUT login
  const embRes = await page.request.post("/api/embeds", {
    headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
    data: { sceneId: boardId, label: "Public smoke embed" },
  });
  expect(embRes.status()).toBe(201);
  const { url: embedUrl } = (await embRes.json()) as { url: string };
  const anonCtx = await browser.newContext();
  const anonPage = await anonCtx.newPage();
  const pageRes = await anonPage.goto(embedUrl);
  expect(pageRes?.status()).toBe(200);
  await expect(anonPage.getByTestId("embed-view")).toBeVisible();
  expect(pageRes?.headers()["content-security-policy"]).toContain("frame-ancestors");
  await anonCtx.close();
});
