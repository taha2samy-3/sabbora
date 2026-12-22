import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { loginAs, openNotes, sql, useFileInputFallback } from "./helpers.ts";

/** Minimal valid PNG (solid color) built in-memory. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: w }, () => rgb).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("create a board, draw, add an image, autosave, reload, rename", async ({ page }) => {
  const externalRequests: string[] = [];
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (
      !host.endsWith("sabbora.localhost") &&
      !r.url().startsWith("data:") &&
      !r.url().startsWith("blob:")
    )
      externalRequests.push(r.url());
  });

  await useFileInputFallback(page);
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    // newer Chromium refuses Excalidraw's window "unload" listener and says so: not our error
    if (m.type() === "error" && !/Permissions policy violation: unload/.test(m.text()))
      consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    if (r.status() >= 400) consoleErrors.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await loginAs(page, "carol");

  // new board
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const canvas = page.locator("canvas.interactive");
  await expect(canvas).toBeVisible();
  const status = page.getByTestId("save-status");
  await expect(status).toHaveText("Saved");

  // draw a rectangle with the toolbar's rectangle tool
  await page.getByTitle(/Rectangle/).click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(600, 450, { steps: 8 });
  await page.mouse.up();
  await expect(status).toHaveText(/Unsaved|Saving/);
  await expect(status).toHaveText("Saved");
  expect(
    Number(sql(`select jsonb_array_length(data->'elements') from scenes where id='${sceneId}'`)),
  ).toBe(1);

  // insert an image through the image tool's file chooser
  const chooser = page.waitForEvent("filechooser");
  await page.getByTitle(/Insert image/).click();
  await (await chooser).setFiles({
    name: "red.png",
    mimeType: "image/png",
    buffer: png(64, 48, [220, 30, 30]),
  });
  await page.mouse.click(800, 500);
  await expect
    .poll(() => Number(sql(`select count(*) from scene_files where scene_id='${sceneId}'`)), {
      timeout: 20_000,
    })
    .toBe(1);
  await expect(status).toHaveText("Saved");
  expect(
    sql(
      `select count(*) from scenes s, jsonb_array_elements(s.data->'elements') e where s.id='${sceneId}' and e->>'type'='image'`,
    ),
  ).toBe("1");

  // thumbnail uploaded after the first save
  await expect
    .poll(() => sql(`select coalesce(thumbnail_key,'') from scenes where id='${sceneId}'`))
    .toContain("thumbnail.png");

  // reload: the board and its image come back
  const fileResponse = page.waitForResponse(
    (r) => r.url().includes(`/api/scenes/${sceneId}/files/`) && r.status() === 200,
  );
  await page.reload();
  await expect(canvas).toBeVisible();
  await fileResponse;
  await expect(status).toHaveText("Saved");

  // rename from the editor title
  const titleInput = page.getByLabel("Board title");
  const title = `Architecture sketch ${Date.now().toString(36)}`;
  await titleInput.fill(title);
  await titleInput.press("Tab");
  await expect.poll(() => sql(`select title from scenes where id='${sceneId}'`)).toBe(title);

  // back on the dashboard with a thumbnail
  await page.getByRole("link", { name: "Back to boards" }).click();
  await page.waitForURL(/\/spaces\/spc_/);
  const card = page.getByRole("link", { name: title });
  await expect(card).toBeVisible();
  await expect(card.locator("img")).toHaveJSProperty("complete", true);

  // fonts and assets are self-hosted: no request left our origin (ADR 0022)
  expect(externalRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("other users cannot open someone else's board", async ({ page, browser }) => {
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const boardUrl = page.url();
  const sceneId = boardUrl.split("/").pop() ?? "";

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await loginAs(page2, "dave");
  const res = await page2.goto(boardUrl);
  expect(res?.status()).toBe(404);
  const api = await page2.request.put(`/api/scenes/${sceneId}`, {
    headers: { origin: new URL(boardUrl).origin, "content-type": "application/json" },
    data: { baseVersion: 1, elements: [], appState: {} },
  });
  expect(api.status()).toBe(404);
  await other.close();
});

test("SVG images: safe ones are stored, unsafe ones are rejected", async ({ page }) => {
  await useFileInputFallback(page);
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const status = page.getByTestId("save-status");
  await expect(page.locator("canvas.interactive")).toBeVisible();

  const insert = async (name: string, svg: string, at: [number, number]) => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByTitle(/Insert image/).click();
    await (await chooser).setFiles({ name, mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
    await page.mouse.click(...at);
  };

  // a normal design-tool SVG is accepted and stored as SVG
  await insert(
    "logo.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" rx="12" fill="#0ea5e9"/><circle cx="60" cy="40" r="22" fill="#fff"/></svg>',
    [500, 400],
  );
  await expect
    .poll(() => sql(`select mime_type from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("image/svg+xml");
  await expect(status).toHaveText("Saved");

  // an SVG with a script handler is refused, removed from the board, and the user is told why
  await insert(
    "evil.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50" onload="alert(document.cookie)"><rect width="50" height="50"/></svg>',
    [800, 400],
  );
  await expect(page.getByText(/Image not added: SVG rejected: event handler/)).toBeVisible();
  await expect(status).toHaveText("Saved");
  expect(sql(`select count(*) from scene_files where scene_id='${sceneId}'`)).toBe("1");
  expect(
    sql(
      `select count(*) from scenes s, jsonb_array_elements(s.data->'elements') e where s.id='${sceneId}' and e->>'type'='image'`,
    ),
  ).toBe("1");

  // stored SVGs are never rendered as a page on our origin
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const res = await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`);
  expect(res.headers()["content-disposition"]).toBe("attachment");
  expect(res.headers()["content-security-policy"]).toContain("sandbox");
});

test("uploads must really be the type they claim", async ({ page }) => {
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const origin = new URL(page.url()).origin;
  const put = (body: string, type: string) =>
    page.request.put(`/api/scenes/${sceneId}/files/abcdef0123456789`, {
      headers: { origin, "content-type": type },
      data: body,
    });
  expect((await put("<html><script>alert(1)</script></html>", "image/png")).status()).toBe(415);
  expect((await put("<html><body>hi</body></html>", "image/svg+xml")).status()).toBe(415);
  expect((await put("plain", "text/html")).status()).toBe(415);
});

test("minimap shows the board and moves the view", async ({ page }) => {
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");

  // two shapes far apart, so the map has something to show
  for (const [x, y] of [
    [300, 250],
    [700, 450],
  ] as const) {
    await page.getByTitle(/Rectangle/).click();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y + 80, { steps: 5 });
    await page.mouse.up();
  }

  const map = page.getByTestId("minimap");
  await expect(map).toBeVisible();
  const snapshot = () => map.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  // the drawn content shows up (not a blank canvas)
  const blank = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    return c.toDataURL();
  });
  await expect.poll(snapshot).not.toBe(blank);
  await page.waitForTimeout(600); // content render is throttled
  const before = await snapshot();

  // click a corner of the map: the view jumps there, so the outlined area moves
  const box = await map.boundingBox();
  if (!box) throw new Error("no minimap box");
  await page.mouse.click(box.x + 10, box.y + 10);
  await expect.poll(snapshot).not.toBe(before);

  await map.screenshot({ path: "e2e/.results/minimap-light.png" });

  // scrolled far from the drawing: the map keeps showing the whole drawing, unchanged
  const frameBefore = await snapshot();
  await page.mouse.move(700, 400);
  await page.mouse.wheel(3000, 2000);
  await expect.poll(snapshot).not.toBe(frameBefore); // a pointer to where you are appears
  await map.screenshot({ path: "e2e/.results/minimap-away.png" });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // click the map: back

  // follows the editor's theme (Shift+Alt+D) and hides in zen mode (Alt+Z)
  await page.locator("canvas.interactive").click({ position: { x: 900, y: 120 } });
  await page.keyboard.press("Shift+Alt+D");
  await expect(map).toHaveAttribute("data-theme", "dark");
  await map.screenshot({ path: "e2e/.results/minimap-dark.png" });
  await page.keyboard.press("Shift+Alt+D");
  await expect(map).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Alt+Z");
  await expect(map).toBeHidden();
  await page.keyboard.press("Alt+Z");
  await expect(map).toBeVisible();

  // hide / show is remembered across reloads
  await page.getByRole("button", { name: "Hide map" }).click();
  await expect(map).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Map", exact: true })).toBeVisible();
  await expect(page.getByTestId("minimap")).toBeHidden();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await expect(page.getByTestId("minimap")).toBeVisible();
});

test("connection points: arrows snap to a shape's side and follow it", async ({ page }) => {
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");

  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 10 });
    await page.mouse.up();
  };
  // A: 300,250 → 420,330 (right middle 420,290); B: 700,450 → 820,530 (left middle 700,490)
  await page.getByTitle(/Rectangle/).click();
  await drag([300, 250], [420, 330]);
  await page.getByTitle(/Rectangle/).click();
  await drag([700, 450], [820, 530]);

  // with the arrow tool, dots show on the shape under the pointer
  const dots = page.getByTestId("connection-points");
  const blank = await dots.evaluate((c: HTMLCanvasElement) => {
    const b = document.createElement("canvas");
    b.width = c.width;
    b.height = c.height;
    return b.toDataURL();
  });
  await page.getByTitle(/Arrow/).first().click();
  await page.mouse.move(415, 292);
  await expect.poll(() => dots.evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(blank);
  await page.screenshot({ path: "e2e/.results/connection-points.png" });

  // drawn a little off both dots: the ends snap onto them
  await drag([424, 296], [694, 484]);

  type Arrow = {
    type: string;
    x: number;
    y: number;
    points: [number, number][];
    customData?: { connect?: Record<string, { id: string; at: [number, number] }> };
  };
  type Rect = { id: string; type: string; x: number; y: number; width: number; height: number };
  const load = () =>
    JSON.parse(sql(`select data->'elements' from scenes where id='${sceneId}'`) || "[]") as (Arrow &
      Rect)[];
  const tip = (a: Arrow, i: number) => {
    const p = a.points.at(i) ?? [0, 0];
    return [Math.round(a.x + p[0]), Math.round(a.y + p[1])];
  };
  await expect
    .poll(() => load().find((e) => e.type === "arrow")?.customData?.connect?.end?.id)
    .toBeTruthy();
  const els = load();
  const [a, b] = els.filter((e) => e.type === "rectangle") as [Rect, Rect];
  const arrow = els.find((e) => e.type === "arrow") as Arrow;
  expect(arrow.customData?.connect).toEqual({
    start: { id: a.id, at: [1, 0.5] },
    end: { id: b.id, at: [0, 0.5] },
  });
  // plain start touches the side; the arrowhead end stops 2 units out
  expect(tip(arrow, 0)).toEqual([Math.round(a.x + a.width), Math.round(a.y + a.height / 2)]);
  expect(tip(arrow, -1)).toEqual([Math.round(b.x - 2), Math.round(b.y + b.height / 2)]);

  // move B by its top edge: the arrow end follows
  await page.keyboard.press("Escape");
  await page
    .getByTitle(/Selection/)
    .first()
    .click();
  await drag([790, 450], [890, 510]);
  await expect.poll(() => load().find((e) => e.id === b.id)?.x).toBeCloseTo(b.x + 100, 0);
  const after = load();
  const b2 = after.find((e) => e.id === b.id) as Rect;
  const arrow2 = after.find((e) => e.type === "arrow") as Arrow;
  expect(tip(arrow2, -1)).toEqual([Math.round(b2.x - 2), Math.round(b2.y + b2.height / 2)]);
  expect(tip(arrow2, 0)).toEqual(tip(arrow, 0)); // the other end stays put

  // a plain line to a rounded diamond's tip ends on the visible tip, not above it
  await page.getByTitle(/Diamond/).click();
  await drag([400, 500], [520, 620]);
  await page.getByTitle(/^Line/).click();
  await drag([300, 420], [461, 497]); // diamond top tip ≈ (461, 500)
  await expect
    .poll(() => load().find((e) => e.type === "line")?.customData?.connect?.end?.at)
    .toEqual([0.5, 0]);
  const diamond = load().find((e) => e.type === "diamond") as Rect;
  const line = load().find((e) => e.type === "line") as Arrow;
  const [, tipY] = tip(line, -1);
  expect(tipY).toBeGreaterThan(diamond.y + 2); // rounded tip is ~r/4 below the box top
  expect(tipY).toBeLessThan(diamond.y + 6);
  await page.screenshot({
    path: "e2e/.results/connection-diamond.png",
    clip: { x: 380, y: 440, width: 160, height: 120 },
  });

  // line ends join line ends: an arrow dropped near a line's end snaps to it and follows it
  await page.getByTitle(/^Line/).click();
  await drag([600, 680], [760, 680]);
  await expect.poll(() => load().filter((e) => e.type === "line").length).toBe(2); // saved
  const l2 = load()
    .filter((e) => e.type === "line")
    .at(-1) as Arrow & Rect; // newest line
  await page.getByTitle(/Arrow/).first().click();
  await drag([950, 730], [764, 684]);
  await expect
    .poll(
      () =>
        load()
          .filter((e) => e.type === "arrow")
          .at(-1)?.customData?.connect?.end,
    )
    .toEqual({ id: l2.id, end: "end" });
  const joined = () =>
    load()
      .filter((e) => e.type === "arrow")
      .at(-1) as Arrow;
  const l2End = () => tip(load().find((e) => e.id === l2.id) as Arrow, -1);
  expect(tip(joined(), -1)).toEqual(l2End());
  await page.keyboard.press("Escape");
  await page
    .getByTitle(/Selection/)
    .first()
    .click();
  await drag([680, 680], [680, 640]); // move the line up by its middle
  await expect.poll(() => l2End()[1]).toBeLessThan(660);
  await expect.poll(() => tip(joined(), -1)).toEqual(l2End());
  await page.screenshot({
    path: "e2e/.results/connection-lines.png",
    clip: { x: 560, y: 600, width: 420, height: 160 },
  });
});

test("markdown text: suggest, convert, direction, edit, back to plain", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  type El = {
    type: string;
    text?: string;
    customData?: { kind?: string; source?: string; options?: { dir?: string } };
  };
  const load = () =>
    JSON.parse(sql(`select data->'elements' from scenes where id='${sceneId}'`) || "[]") as El[];

  const source = [
    "# خطة الأسبوع",
    "- [x] نخلص الـ login",
    "- [ ] Markdown **text**",
    "",
    "| Task | Owner |",
    "|---|---|",
    "| Spec | سارة |",
    "",
    "Use `mise run dev` then see [docs](https://example.com)",
  ];
  await page.getByTitle(/^Text/).click();
  await page.mouse.click(420, 220);
  for (const [i, line] of source.entries()) {
    if (i) await page.keyboard.press("Enter");
    await page.keyboard.insertText(line);
  }
  await page.keyboard.press("Escape");

  // plain text that looks like Markdown: suggested, not converted by itself
  const bar = page.getByTestId("text-format");
  await expect(bar.getByText("Looks like Markdown")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Plain" })).toHaveAttribute("aria-pressed", "true");
  await bar.getByRole("button", { name: "Markdown" }).click();
  await expect(bar.getByRole("button", { name: "Markdown" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // saved as an image carrying its source; the SVG passed the upload checks
  await expect
    .poll(() => load().find((e) => e.type === "image")?.customData?.source)
    .toBe(source.join("\n"));
  expect(load().some((e) => e.type === "text")).toBe(false);
  await expect
    .poll(() => sql(`select mime_type from scene_files where scene_id='${sceneId}'`))
    .toContain("image/svg+xml");
  await page.mouse.click(1000, 700); // deselect for a clean screenshot
  await page.waitForTimeout(300);
  await page.screenshot({
    path: "e2e/.results/markdown-auto.png",
    clip: { x: 380, y: 180, width: 620, height: 460 },
  });
  await page.keyboard.press("Shift+Alt+D"); // dark theme
  await page.waitForTimeout(400);
  await page.screenshot({
    path: "e2e/.results/markdown-dark.png",
    clip: { x: 380, y: 180, width: 620, height: 300 },
  });
  await page.keyboard.press("Shift+Alt+D");

  // direction: force LTR (code stays LTR in every mode)
  const block = page.locator("canvas.interactive");
  await block.click({ position: { x: 500, y: 260 } });
  await bar.getByRole("button", { name: "Direction: ltr" }).click();
  await expect
    .poll(() => load().find((e) => e.type === "image")?.customData?.options?.dir)
    .toBe("ltr");
  await page.mouse.click(1000, 700);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: "e2e/.results/markdown-ltr.png",
    clip: { x: 380, y: 180, width: 620, height: 460 },
  });

  // edit the source: double-click opens the editor
  await block.dblclick({ position: { x: 500, y: 260 } });
  const editor = page.getByTestId("markdown-source");
  await expect(editor).toBeVisible();
  await editor.press("End");
  await editor.press("Control+End");
  await editor.pressSequentially("\n\n> done ✅");
  await editor.press("Escape");
  await expect
    .poll(() => load().find((e) => e.type === "image")?.customData?.source)
    .toBe(`${source.join("\n")}\n\n> done ✅`);

  // back to plain: the text is the Markdown source, nothing lost
  await block.click({ position: { x: 500, y: 260 } });
  await bar.getByRole("button", { name: "Plain" }).click();
  await expect
    .poll(() => load().find((e) => e.type === "text")?.text)
    .toBe(`${source.join("\n")}\n\n> done ✅`);
  expect(load().some((e) => e.type === "image")).toBe(false);
  expect(errors).toEqual([]);
});

test("notes: markdown notes linked to elements, markers, edit, permissions, delete", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");

  // a rectangle, still selected after drawing
  await page.getByTitle(/Rectangle/).click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(560, 400, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(() =>
      sql(`select jsonb_array_length(data->'elements') from scenes where id='${sceneId}'`),
    )
    .toBe("1");
  const rectId = sql(`select data->'elements'->0->>'id' from scenes where id='${sceneId}'`);

  // Notes button → new note for the selection
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("No notes yet.")).toBeVisible();
  await panel.getByRole("button", { name: "New note for selection" }).click();
  await panel
    .getByLabel("Note (Markdown)")
    .fill("# Review\n- [ ] check the size\n\nسؤال: **ده آخر مقاس؟**");
  await expect(panel.getByRole("button", { name: "Rectangle", exact: true })).toBeVisible(); // linked chip
  await panel.getByRole("button", { name: "Save" }).click();

  const card = panel.getByTestId("note-card");
  await expect(card.getByRole("heading", { name: "Review" })).toBeVisible();
  await expect(card.locator("strong")).toHaveText("ده آخر مقاس؟");
  await expect(page.getByTestId("sidebar-toggle")).toContainText("1");
  await expect
    .poll(() => sql(`select element_ids::text from scene_notes where scene_id='${sceneId}'`))
    .toBe(`["${rectId}"]`);
  await panel.screenshot({ path: "e2e/.results/notes-panel.png" });

  // the linked rectangle shows a marker; clicking it opens the note
  const marker = page.getByTestId("note-marker");
  await expect(marker).toHaveCount(1);
  await page.getByTestId("sidebar-toggle").click();
  await expect(panel).toBeHidden();
  await page.screenshot({
    path: "e2e/.results/notes-marker.png",
    clip: { x: 360, y: 260, width: 260, height: 180 },
  });
  await marker.click();
  await expect(panel).toBeVisible();

  // edit
  await card.getByRole("button", { name: "Edit" }).click();
  await panel.getByLabel("Note (Markdown)").fill("# Review\n- [x] check the size");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => sql(`select body from scene_notes where scene_id='${sceneId}'`))
    .toBe("# Review\n- [x] check the size");

  // someone without access to the board cannot read its notes
  const other = await browser.newContext();
  const bob = await other.newPage();
  await loginAs(bob, "bob");
  expect((await bob.request.get(`/api/scenes/${sceneId}/notes`)).status()).toBe(404);
  await other.close();

  // delete
  page.once("dialog", (d) => void d.accept());
  await card.getByRole("button", { name: "Delete" }).click();
  await expect(card).toHaveCount(0);
  await expect(marker).toHaveCount(0);
  expect(sql(`select count(*) from scene_notes where scene_id='${sceneId}'`)).toBe("0");
  expect(errors).toEqual([]);
});

test("links to objects: from a note and from a markdown block (with a GitHub alert)", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  type El = {
    id: string;
    type: string;
    x: number;
    y: number;
    width: number;
    customData?: {
      render?: {
        width?: number;
        hotspots: { rect: { x: number; y: number; w: number; h: number }; href: string }[];
      };
    };
  };
  const load = () =>
    JSON.parse(sql(`select data->'elements' from scenes where id='${sceneId}'`) || "[]") as El[];
  const rect = async (from: [number, number], to: [number, number]) => {
    await page.getByTitle(/Rectangle/).click();
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 5 });
    await page.mouse.up();
  };
  await rect([300, 250], [420, 330]);
  await rect([760, 520], [880, 600]);
  await expect.poll(() => load().length).toBe(2);
  const [a, b] = load() as [El, El];
  const selectedPanel = page.getByText("Stroke", { exact: true }); // properties show when something is selected
  const deselect = async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(600, 760);
    await expect(selectedPanel).toBeHidden();
  };

  // note: "Link to object" → click rectangle B → [Rectangle](#el=B) at the caret
  await deselect();
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: "New note" }).click();
  const box = panel.getByLabel("Note (Markdown)");
  await box.fill("Check ");
  await panel.getByTestId("link-to-object").click();
  await expect(panel.getByTestId("link-to-object")).toHaveText(/Click an object/);
  await page.mouse.click(820, 560);
  await expect(box).toHaveValue(`Check [Rectangle](#el=${b.id})`);
  await panel.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => sql(`select element_ids::text from scene_notes where scene_id='${sceneId}'`))
    .toBe(`["${b.id}"]`);
  // clicking the link in the note selects the object (and doesn't navigate)
  await deselect();
  await panel.getByTestId("note-card").getByRole("link", { name: "Rectangle" }).click();
  await expect(selectedPanel).toBeVisible();
  expect(page.url()).not.toContain("#el=");
  await page.getByTestId("sidebar-toggle").click();

  // markdown block with an alert and a link to rectangle A; Ctrl+click the link selects A
  await deselect();
  await page.getByTitle(/^Text/).click();
  await page.mouse.click(420, 420);
  await page.keyboard.insertText("> [!NOTE]");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText(`> see [the first box](#el=${a.id})`);
  await page.keyboard.press("Escape");
  await page.getByTestId("text-format").getByRole("button", { name: "Markdown" }).click();
  await expect
    .poll(() => load().find((e) => e.type === "image")?.customData?.render?.hotspots?.[0]?.href)
    .toBe(`#el=${a.id}`);
  // read the block once it is saved and stable (a later save can still move or resize it)
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  const blockJson = () => JSON.stringify(load().find((e) => e.type === "image") ?? null);
  let last = "";
  await expect
    .poll(
      () => {
        const now = blockJson();
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [500] },
    )
    .toBe(true);
  const block = JSON.parse(last) as El;
  // where the block is on screen: its format bar sits 44px above its top-left corner
  // (following the note link scrolled the view, so the typing point is no guide)
  await expect(page.getByTestId("text-format")).toBeVisible();
  const bar = await page.getByTestId("text-format").boundingBox();
  if (!bar) throw new Error("the block's format bar is not shown");
  const corner = { x: bar.x, y: bar.y + 44 };
  await deselect();
  await page.screenshot({
    path: "e2e/.results/markdown-alert-link.png",
    clip: { x: corner.x - 10, y: corner.y - 10, width: 360, height: 120 },
  });
  const h = block.customData?.render?.hotspots?.[0]?.rect ?? { x: 0, y: 0, w: 0, h: 0 };
  // hotspots are in the rendered SVG's units; the element may be drawn at another width
  const k = block.width / (block.customData?.render?.width ?? block.width);
  await page.keyboard.down("Control");
  await page.mouse.click(corner.x + (h.x + h.w / 2) * k, corner.y + (h.y + h.h / 2) * k);
  await page.keyboard.up("Control");
  await expect(selectedPanel).toBeVisible();
  expect(errors).toEqual([]);
});

test("keyboard shortcuts work without clicking the canvas first", async ({ page }) => {
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  // right after load (once the editor is up), no click on the canvas
  await expect(page.getByTestId("toolbar-rectangle")).toBeAttached();
  await expect(async () => {
    await page.keyboard.press("r");
    await expect(page.getByTestId("toolbar-rectangle")).toBeChecked({ timeout: 500 });
  }).toPass();
  await expect(page.getByTestId("toolbar-rectangle")).toBeChecked();
  // after focus moved to our own UI (minimap, notes)
  await page.getByTestId("minimap").click();
  await page.keyboard.press("o");
  await expect(page.getByTestId("toolbar-ellipse")).toBeChecked();
  await openNotes(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("d");
  await expect(page.getByTestId("toolbar-diamond")).toBeChecked();
  // typing in a note doesn't trigger shortcuts
  await page.getByTestId("notes-panel").getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Note (Markdown)").fill("r");
  await expect(page.getByTestId("toolbar-diamond")).toBeChecked();
});

test("markdown tool: its own toolbar button next to Text creates a block", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  // the button sits right after the Text tool
  const tool = page.getByTestId("toolbar-markdown");
  await expect(tool).toBeAttached();
  expect(
    await page.evaluate(
      () =>
        document
          .querySelector('[data-testid="toolbar-text"]')
          ?.closest("label")
          ?.nextElementSibling?.querySelector("[data-testid=toolbar-markdown]") != null,
    ),
  ).toBe(true);
  await page.getByTitle(/^Markdown —/).click();
  await expect(tool).toBeChecked();
  await page.mouse.click(500, 380);
  await expect(tool).not.toBeChecked();
  const src = page.getByTestId("markdown-source");
  await expect(src).toBeFocused();
  await src.fill("## Plan\n- [x] draw\n- [ ] **ship**");
  await page.keyboard.press("Escape");
  await expect
    .poll(() =>
      sql(
        `select e->'customData'->>'source' from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
      ),
    )
    .toBe("## Plan\n- [x] draw\n- [ ] **ship**");
  // the new block is selected: its format bar shows Markdown
  await expect(
    page.getByTestId("text-format").getByRole("button", { name: "Markdown" }),
  ).toHaveAttribute("aria-pressed", "true");
  // a selected block is text to the user: our hint, no "Crop image"
  await expect(page.locator(".HintViewer > span")).toBeHidden(); // Excalidraw's "crop" hint
  expect(
    await page.locator(".HintViewer").evaluate((h) => getComputedStyle(h, "::after").content),
  ).toContain("edit the Markdown");
  await expect(page.getByRole("button", { name: "Crop image" })).toBeHidden();
  await page.screenshot({ path: "e2e/.results/markdown-tool.png" });
  // an empty editor creates nothing
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(500, 650);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  expect(
    sql(
      `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image' and not coalesce((e->>'isDeleted')::bool,false)`,
    ),
  ).toBe("1");
  expect(errors).toEqual([]);
});

test("notes v2: color with default levels, direction, labels, filter, legend; plain block editor", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await page.getByTitle(/Rectangle/).click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(520, 380, { steps: 5 });
  await page.mouse.up(); // the new rectangle stays selected

  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: "New note for selection" }).click();
  const box = panel.getByLabel("Note (Markdown)");
  // a note is classified by its level (color), so its editor has no alert buttons
  await expect(panel.getByTestId("alert-bar")).toHaveCount(0);
  await box.fill("> [!WARNING]\n> Login fails");
  await expect(panel.getByTestId("note-level")).toHaveText("No level");
  await panel.getByRole("button", { name: "Color: Red (Critical)" }).click();
  await expect(panel.getByTestId("note-level")).toHaveText("Critical"); // the color gives the level
  await panel.getByRole("button", { name: "Note direction: rtl" }).click();
  await panel.getByPlaceholder("bug, design, needs review").fill("bug, auth, Bug");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() =>
      sql(`select color||'|'||dir||'|'||labels::text from scene_notes where scene_id='${sceneId}'`),
    )
    .toBe('red|rtl|["bug", "auth"]');
  const first = panel.getByTestId("note-card").first();
  await expect(first.getByTestId("note-meaning")).toHaveText("Critical");
  // no "note inside a note": inside a note an alert is a plain quote, the card's level is its kind
  await expect(first.locator(".md-alert")).toHaveCount(0);
  await expect(first.locator("blockquote")).toContainText("Login fails");
  await expect(first.locator(".note-md")).not.toContainText("[!WARNING]");
  await expect(first.locator(".note-md")).toHaveAttribute("dir", "rtl");
  // the marker on the rectangle takes the note's color
  await expect(page.getByTestId("note-marker")).toHaveCSS("background-color", "rgb(224, 49, 49)");
  // and stays on it while the board scrolls
  const marker = page.getByTestId("note-marker");
  const m0 = (await marker.boundingBox()) ?? { x: 0, y: 0 };
  await page.mouse.move(300, 600);
  await page.mouse.wheel(0, 150);
  await expect
    .poll(async () => Math.round((await marker.boundingBox())?.y ?? 0))
    .toBe(Math.round(m0.y - 150));

  // a second note: green, label "auth"
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: /^New note/ }).click();
  await panel.getByLabel("Note (Markdown)").fill("Session done");
  await panel.getByRole("button", { name: "Color: Green (Done)" }).click();
  await panel.getByPlaceholder("bug, design, needs review").fill("auth");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel.getByTestId("note-card")).toHaveCount(2);

  // filter by color, then by a label on a card
  const filter = panel.getByTestId("notes-filter");
  await filter.getByRole("button", { name: "Filter level: Done" }).click();
  await expect(panel.getByTestId("note-card")).toHaveCount(1);
  await expect(panel.getByTestId("note-card")).toContainText("Session done");
  await filter.getByRole("button", { name: "Clear" }).click();
  await expect(panel.getByTestId("note-card")).toHaveCount(2);
  await panel.getByTestId("note-label").filter({ hasText: "#bug" }).click();
  await expect(panel.getByTestId("note-card")).toHaveCount(1);
  await expect(panel.getByTestId("note-card")).toContainText("Login fails");
  await filter.getByRole("button", { name: "Clear" }).click();

  // rename a level for this board
  await panel.getByTestId("notes-legend-toggle").click();
  const legend = panel.getByTestId("notes-legend");
  await expect(legend.getByLabel("Level name for Red")).toHaveValue("Critical");
  await legend.getByLabel("Level name for Red").fill("Blocker");
  await legend.getByRole("button", { name: "Save levels" }).click();
  await expect(legend).toBeHidden();
  await expect(panel.getByTestId("note-meaning").first()).toHaveText("Blocker");
  expect(sql(`select note_legend->>'red' from scenes where id='${sceneId}'`)).toBe("Blocker");
  await page.screenshot({ path: "e2e/.results/notes-v2.png" });
  await page.getByTestId("sidebar-toggle").click();

  // a Markdown block editor is just the source: no alert buttons, no "Link to object"
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(300, 520);
  await expect(page.getByTestId("markdown-source")).toBeFocused();
  await expect(page.getByTestId("alert-bar")).toHaveCount(0);
  await expect(page.getByTestId("md-link-to-object")).toHaveCount(0);
  await page.keyboard.insertText("> [!TIP]\n> Use Ctrl+Enter");
  await page.keyboard.press("Escape");
  await expect
    .poll(() =>
      sql(
        `select e->'customData'->>'source' from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
      ),
    )
    .toBe("> [!TIP]\n> Use Ctrl+Enter");
  expect(errors).toEqual([]);
});

test("markdown block height: sides change only the width, bottom fixes the height, Fit height", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(300, 200);
  const lines = Array.from({ length: 10 }, (_, i) => `- item ${i + 1}`).join("\n");
  await page.getByTestId("markdown-source").fill(`## List\n${lines}`);
  await page.keyboard.press("Escape");
  type Block = {
    x: number;
    y: number;
    width: number;
    height: number;
    customData: { options: { width: number; height?: number }; render: { height: number } };
  };
  const block = () =>
    JSON.parse(
      sql(
        `select e from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image' and not coalesce((e->>'isDeleted')::bool,false)`,
      ) || "null",
    ) as Block | null;
  await expect.poll(() => block()?.height ?? 0).toBeGreaterThan(200);
  const b0 = block() as Block;
  const at = { x: 300 - b0.x, y: 200 - b0.y }; // screen = scene + at (zoom 1)
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 8 });
    await page.mouse.up();
  };
  const bottom = at.y + b0.y + b0.height;
  const centerX = at.x + b0.x + b0.width / 2;

  // bottom handle up 100px: the height is fixed, the width stays, the rest is cut
  await drag([centerX, bottom + 1], [centerX, bottom - 99]); // the edge itself is the handle
  await expect.poll(() => block()?.customData.options.height ?? 0).toBeGreaterThan(0);
  const b1 = block() as Block;
  expect(Math.abs(b1.height - (b0.height - 100))).toBeLessThan(6);
  expect(b1.customData.render.height).toBe(b1.height);
  expect(Math.abs(b1.width - b0.width)).toBeLessThan(2);
  await page.screenshot({ path: "e2e/.results/markdown-fixed-height.png" });

  // right handle +120px: only wider, the fixed height stays
  const right = at.x + b1.x + b1.width;
  const midY = at.y + b1.y + b1.height / 2;
  await drag([right + 1, midY], [right + 121, midY]);
  await expect.poll(() => block()?.customData.options.width ?? 0).toBeGreaterThan(b1.width + 100);
  const b2 = block() as Block;
  expect(Math.abs(b2.height - b1.height)).toBeLessThan(2);

  // Fit height: back to following the content
  await page.getByTestId("text-format").getByRole("button", { name: "Fit height" }).click();
  await expect.poll(() => block()?.customData.options.height ?? null).toBe(null);
  const b3 = block() as Block;
  expect(b3.height).toBeGreaterThan(b2.height + 50);
  expect(errors).toEqual([]);
});

test("mermaid in markdown: fences render as drawings, errors stay readable, upload accepted", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await expect(page.getByTestId("toolbar-markdown")).toBeAttached();
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(400, 300);
  const source = [
    "## Flow",
    "```mermaid",
    "flowchart LR",
    "  A[Start] --> B{Ready?}",
    "  B -->|yes| C[Ship it]",
    "  B -->|no| A",
    "```",
    "```mermaid",
    "flowchart LR",
    "  A --> --> (",
    "```",
  ].join("\n");
  await page.getByTestId("markdown-source").fill(source);
  await page.keyboard.press("Escape");
  await expect
    .poll(() => sql(`select count(*) from scene_files f where f.scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("1");
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const res = await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`);
  expect(res.status()).toBe(200);
  const svg = await res.text();
  expect(
    sql(
      `select (e->>'width')::int from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
    ),
  ).toBe("720");
  // the good fence became a drawing: nested <svg> with its node labels, not the code
  expect(svg.match(/<svg/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  for (const word of [">Start<", ">Ready?<", ">Ship<"]) expect(svg).toContain(word);
  expect(svg).not.toContain("flowchart LR</");
  expect(svg).not.toContain("foreignObject");
  // the bad fence keeps its code, with the error line above it
  expect(svg).toContain('fill="rgb(201, 42, 42)">Mermaid:<');
  expect(svg.match(/>flowchart</g)?.length).toBe(1); // only the bad fence's code is left
  await page.screenshot({ path: "e2e/.results/markdown-mermaid.png" });
  expect(errors).toEqual([]);
});

test("mermaid in notes: preview and saved cards show the drawing as an image", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: "New note" }).click();
  await panel
    .getByLabel("Note (Markdown)")
    .fill(
      "Plan\n```mermaid\nsequenceDiagram\n  Alice->>Bob: Hi\n```\n```mermaid\nnot a diagram ((\n```",
    );
  await panel.getByRole("button", { name: "Preview" }).click();
  const drawn = panel.locator("img.note-diagram");
  await expect(drawn).toHaveCount(1);
  await expect(panel.locator(".note-diagram-error")).toContainText("Mermaid:");
  await panel.getByRole("button", { name: "Save" }).click();
  const card = panel.getByTestId("note-card").first();
  const img = card.locator("img.note-diagram");
  await expect(img).toBeVisible();
  // the data: SVG really decodes and has a size
  await expect
    .poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(50);
  expect(await img.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  await expect(card.locator("pre code.language-mermaid")).toHaveCount(1); // the bad one stays code
  await card.screenshot({ path: "e2e/.results/note-mermaid.png" });
  expect(errors).toEqual([]);
});

test("plantuml via our own Kroki: block and note draw it, the API checks its input", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  // the API: unknown engines are refused; !include reads nothing (Kroki safe mode)
  const api = (data: object) =>
    page.request.post(`/api/scenes/${sceneId}/diagrams`, {
      data,
      headers: { origin: new URL(page.url()).origin },
    });
  expect((await api({ engine: "unknown-engine", source: "a" })).status()).toBe(400);
  const ok = await api({ engine: "plantuml", source: "@startuml\nA -> B: hi\n@enduml" });
  expect(ok.status()).toBe(200);
  expect(((await ok.json()) as { svg: string }).svg).toMatch(/^<svg/);
  // the same diagram again comes from the Valkey cache
  const again = await api({ engine: "plantuml", source: "@startuml\nA -> B: hi\n@enduml" });
  expect(again.headers()["x-sabbora-cache"]).toBe("hit");
  const inc = await api({ engine: "plantuml", source: "@startuml\n!include /etc/passwd\n@enduml" });
  expect(await inc.text()).not.toContain("root:");

  // a block on the board
  await expect(page.getByTestId("toolbar-markdown")).toBeAttached();
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(400, 300);
  await page
    .getByTestId("markdown-source")
    .fill(
      "## Login\n```plantuml\n@startuml\nUser -> Server: login\nServer --> User: token\n@enduml\n```",
    );
  await page.keyboard.press("Escape");
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("1");
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const svg = await (await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`)).text();
  expect(svg.match(/<svg/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  expect(svg).toContain("Server");
  expect(svg).not.toContain("@startuml");
  expect(svg).not.toContain("<?plantuml");
  await page.screenshot({ path: "e2e/.results/markdown-plantuml.png" });

  // a note
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: /^New note/ }).click();
  await panel.getByLabel("Note (Markdown)").fill("```puml\n@startuml\nA -> B: ok\n@enduml\n```");
  await panel.getByRole("button", { name: "Save" }).click();
  const img = panel.getByTestId("note-card").first().locator("img.note-diagram");
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute("alt", "PlantUML diagram");
  await expect
    .poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test("generate menu: PlantUML diagram sits after Mermaid and opens a template", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await page.locator(".App-toolbar__extra-tools-trigger").click();
  const item = page.getByTestId("toolbar-plantuml");
  await expect(item).toBeVisible();
  await expect(item).toHaveText(/PlantUML diagram/);
  // right after "Mermaid to Excalidraw", looking like it
  expect(
    await item.evaluate((b) => ({
      prev: b.previousElementSibling?.textContent ?? "",
      cls: b.className === b.previousElementSibling?.className,
    })),
  ).toEqual({ prev: expect.stringContaining("Mermaid"), cls: true });
  await page.screenshot({ path: "e2e/.results/generate-plantuml.png" });
  await item.click();
  await expect(item).toBeHidden(); // the menu closed
  const src = page.getByTestId("markdown-source");
  await expect(src).toBeFocused();
  // CodeMirror: one element per line, innerText joins them with new lines
  await expect
    .poll(() => src.innerText())
    .toMatch(/```plantuml\n@startuml\nAlice -> Bob: Hello\n@enduml\n```/);
  // the message line is selected: typing replaces it
  await page.keyboard.type("Web -> API: login");
  await page.keyboard.press("Escape");
  await expect
    .poll(
      () =>
        sql(
          `select e->'customData'->>'source' from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
        ),
      { timeout: 20_000 },
    )
    .toBe("```plantuml\n@startuml\nWeb -> API: login\n@enduml\n```");
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("1");
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const svg = await (await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`)).text();
  expect(svg).toContain(">API<");
  await page.screenshot({ path: "e2e/.results/generate-plantuml-block.png" });
  expect(errors).toEqual([]);
});

test("arabic in the Hand look uses the handwritten Arabic font, Clean keeps Plex", async ({
  page,
}) => {
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  // the board's own hand-drawn fonts get Marhey for Arabic letters
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.fonts).some(
          (f) => f.family.replace(/"/g, "") === "Excalifont" && /U\+0?600/i.test(f.unicodeRange),
        ),
      ),
    )
    .toBe(true);
  expect((await page.request.get("/excalidraw/fonts/Marhey/Marhey-400.woff2")).status()).toBe(200);
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(400, 300);
  await page.getByTestId("markdown-source").fill("## أهلاً بيكم\nخطة **الشغل**");
  await page.keyboard.press("Escape");
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("1");
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const hand = await (await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`)).text();
  expect(hand).toContain("font-family:SabMdArabicHand");
  // Clean: Plex, no handwritten face
  await page.getByTestId("text-format").getByRole("button", { name: "Clean" }).click();
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("2");
  const cleanId = sql(
    `select id from scene_files where scene_id='${sceneId}' and id <> '${fileId}'`,
  );
  const clean = await (await page.request.get(`/api/scenes/${sceneId}/files/${cleanId}`)).text();
  expect(clean).toContain("font-family:SabMdArabic;");
  expect(clean).not.toContain("SabMdArabicHand");
  await page.screenshot({ path: "e2e/.results/markdown-arabic-hand.png" });
});

test("task checkboxes: click to tick in a block (selected, or Ctrl+click) and in a note", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  type Spot = {
    type: string;
    index?: number;
    rect: { x: number; y: number; w: number; h: number };
  };
  type Block = {
    x: number;
    y: number;
    width: number;
    customData: { source: string; render: { width: number; hotspots: Spot[] } };
  };
  const block = () =>
    JSON.parse(
      sql(
        `select e from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image' and not coalesce((e->>'isDeleted')::bool,false)`,
      ) || "null",
    ) as Block | null;
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(500, 380); // the block's top-left corner lands here
  await page.getByTestId("markdown-source").fill("## Todo\n- [ ] first\n- [ ] second");
  await page.keyboard.press("Escape");
  await expect
    .poll(() => block()?.customData.render.hotspots.filter((h) => h.type === "task").length ?? 0)
    .toBe(2);
  const spotAt = (i: number) => {
    const b = block() as Block;
    const k = b.width / b.customData.render.width;
    const r = b.customData.render.hotspots.find((h) => h.type === "task" && h.index === i)?.rect;
    if (!r) throw new Error("no checkbox");
    return [500 + (r.x + r.w / 2) * k, 380 + (r.y + r.h / 2) * k] as const;
  };
  // the new block is selected: a plain click on a checkbox ticks it
  await page.mouse.click(...spotAt(1));
  await expect.poll(() => block()?.customData.source).toBe("## Todo\n- [ ] first\n- [x] second");
  // not selected: the first click only selects the block
  await page.keyboard.press("Escape");
  await page.mouse.click(1000, 760);
  await page.mouse.click(...spotAt(0));
  await page.waitForTimeout(600);
  expect(block()?.customData.source).toBe("## Todo\n- [ ] first\n- [x] second");
  // Ctrl+click works at any time
  await page.keyboard.press("Escape");
  await page.mouse.click(1000, 760);
  await page.keyboard.down("Control");
  await page.mouse.click(...spotAt(0));
  await page.keyboard.up("Control");
  await expect.poll(() => block()?.customData.source).toBe("## Todo\n- [x] first\n- [x] second");
  await page.screenshot({ path: "e2e/.results/markdown-tasks.png" });

  // a note: editors tick it right in the card
  await page.keyboard.press("Escape");
  await page.mouse.click(1000, 760);
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: "New note" }).click();
  await panel.getByLabel("Note (Markdown)").fill("- [ ] call the client\n- [x] send the plan");
  await panel.getByRole("button", { name: "Save" }).click();
  const card = panel.getByTestId("note-card").first();
  await card.getByRole("checkbox", { name: "Mark as done" }).click();
  await expect
    .poll(() => sql(`select body from scene_notes where scene_id='${sceneId}'`))
    .toBe("- [x] call the client\n- [x] send the plan");
  await expect(card.getByRole("checkbox", { name: "Mark as not done" })).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("code colors (Shiki): fenced code in a block and in a note is highlighted", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  const code = '```ts\nconst answer: number = 42;\nexport function hi() { return "hi"; }\n```';
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(400, 300);
  await page.getByTestId("markdown-source").fill(`## Code\n${code}`);
  await page.keyboard.press("Escape");
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("1");
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const svg = await (await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`)).text();
  // the code's words come in several colors (keyword, number, string, plain)
  const fills = new Set(
    [...svg.matchAll(/font-family="SabMdMono[^"]*"[^>]*fill="([^"]+)"/g)].map((m) => m[1]),
  );
  expect(fills.size).toBeGreaterThanOrEqual(3);
  await page.screenshot({ path: "e2e/.results/markdown-shiki.png" });

  await page.keyboard.press("Escape");
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: "New note" }).click();
  await panel.getByLabel("Note (Markdown)").fill(code);
  await panel.getByRole("button", { name: "Save" }).click();
  const highlighted = panel.getByTestId("note-card").first().locator('code[data-highlighted="ts"]');
  await expect(highlighted).toBeVisible();
  expect(await highlighted.locator("span[style*='color']").count()).toBeGreaterThan(3);
  expect(errors).toEqual([]);
});

test("paste: Markdown-looking text offers 'Paste as Markdown' or plain text; HTML tables convert", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await expect(page.getByTestId("toolbar-markdown")).toBeAttached();
  const paste = (text: string, html = "") =>
    page.evaluate(
      ([t, h]) => {
        const data = new DataTransfer();
        data.setData("text/plain", t);
        if (h) data.setData("text/html", h);
        document.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      [text, html] as const,
    );
  const live = (type: string) =>
    Number(
      sql(
        `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='${type}' and not coalesce((e->>'isDeleted')::bool,false)`,
      ),
    );
  const offer = page.getByTestId("paste-offer");

  // Markdown → a block
  await page.mouse.move(500, 300);
  await paste("# Plan\n- design\n- build");
  await expect(offer).toBeVisible();
  await offer.getByRole("button", { name: "Paste as Markdown" }).click();
  await expect(offer).toBeHidden();
  await expect
    .poll(() =>
      sql(
        `select e->'customData'->>'source' from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
      ),
    )
    .toBe("# Plan\n- design\n- build");

  // HTML from a web page: its table becomes a GFM table
  await page.keyboard.press("Escape");
  await page.mouse.move(500, 650);
  await paste(
    "Task Who\nShip Ali",
    "<table><thead><tr><th>Task</th><th>Who</th></tr></thead><tbody><tr><td>Ship</td><td>Ali</td></tr></tbody></table>",
  );
  await offer.getByRole("button", { name: "Paste as Markdown" }).click();
  await expect.poll(() => live("image")).toBe(2);
  expect(
    sql(
      `select e->'customData'->>'source' from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image' and e->'customData'->>'source' like '%|%'`,
    ),
  ).toContain("| Ship | Ali |");

  // plain text: Excalidraw pastes it its own way (a text per line)
  await page.keyboard.press("Escape");
  await page.mouse.move(900, 400);
  await paste("## Notes\n- one");
  await offer.getByRole("button", { name: "Paste as plain text" }).click();
  await expect.poll(() => live("text")).toBe(2);

  // ordinary text is never held back
  await page.keyboard.press("Escape");
  await page.mouse.move(900, 700);
  await paste("just a sentence");
  await expect.poll(() => live("text")).toBe(3);
  await expect(offer).toBeHidden();
  expect(errors).toEqual([]);
});

test("math (MathJax): inline and display formulas draw in a block and in a note", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  const source =
    "Energy $E=mc^2$ on $\\mathbb{R}$, costs $5 and $10\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$";
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(400, 300);
  await page.getByTestId("markdown-source").fill(source);
  await page.keyboard.press("Escape");
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${sceneId}'`), {
      timeout: 20_000,
    })
    .toBe("1");
  const fileId = sql(`select id from scene_files where scene_id='${sceneId}'`);
  const svg = await (await page.request.get(`/api/scenes/${sceneId}/files/${fileId}`)).text();
  expect(svg.match(/<svg/g)?.length).toBe(4); // the block + 3 formulas
  expect(svg).not.toContain("\\int");
  expect(svg).not.toContain("mathbb");
  expect(svg).toContain(">$5<"); // a price is not math
  await page.screenshot({ path: "e2e/.results/markdown-math.png" });

  await page.keyboard.press("Escape");
  await openNotes(page);
  const panel = page.getByTestId("notes-panel");
  await panel.getByRole("button", { name: "New note" }).click();
  await panel.getByLabel("Note (Markdown)").fill(source);
  await panel.getByRole("button", { name: "Save" }).click();
  const card = panel.getByTestId("note-card").first();
  await expect(card.locator("img.note-math")).toHaveCount(2);
  await expect(card.locator("img.note-math-display")).toHaveCount(1);
  await expect
    .poll(() =>
      card
        .locator("img.note-math-display")
        .evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test("mermaid to shapes: a block's flowchart becomes editable Excalidraw shapes", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await page.getByTitle(/^Markdown —/).click();
  await page.mouse.click(300, 250);
  await page
    .getByTestId("markdown-source")
    .fill("## Flow\n```mermaid\nflowchart LR\n  A[Start] --> B[Ship]\n```");
  await page.keyboard.press("Escape");
  const bar = page.getByTestId("text-format");
  await bar.getByRole("button", { name: "To shapes" }).click();
  const types = () =>
    sql(
      `select string_agg(e->>'type', ',' order by e->>'type') from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and not coalesce((e->>'isDeleted')::bool,false)`,
    );
  // the block stays; two boxes, their labels and the arrow are added
  await expect.poll(types, { timeout: 20_000 }).toMatch(/arrow.*image.*rectangle.*rectangle/);
  expect(
    sql(
      `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='text' and e->>'text' in ('Start','Ship')`,
    ),
  ).toBe("2");
  await page.screenshot({ path: "e2e/.results/mermaid-to-shapes.png" });
  expect(errors).toEqual([]);
});

test("drop .mmd / .puml / .md files on the board: each becomes a block", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  // the drop handler belongs to the Markdown layer, which mounts with its toolbar button
  await expect(page.getByTestId("toolbar-markdown")).toBeAttached();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["flowchart LR\n  A --> B"], "flow.mmd", { type: "" }));
    dt.items.add(new File(["@startuml\nA -> B: hi\n@enduml"], "seq.puml", { type: "" }));
    dt.items.add(new File(["# Readme\n- one"], "README.md", { type: "text/markdown" }));
    const canvas =
      document.querySelector(".excalidraw__canvas.interactive") ?? document.querySelector("canvas");
    canvas?.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: dt,
        clientX: 300,
        clientY: 250,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const sources = () =>
    sql(
      `select string_agg(e->'customData'->>'source', ' | ' order by e->'customData'->>'source' collate "C") from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and e->>'type'='image'`,
    );
  await expect
    .poll(sources, { timeout: 30_000 })
    .toBe(
      "# Readme\n- one | ```mermaid\nflowchart LR\n  A --> B\n``` | ```plantuml\n@startuml\nA -> B: hi\n@enduml\n```",
    );
  await page.screenshot({ path: "e2e/.results/drop-files.png" });
  expect(errors).toEqual([]);
});

test("one sidebar: library search, sticky notes, comments with replies, presentation", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "carol");
  await page.getByRole("button", { name: "New board" }).click();
  await page.waitForURL(/\/s\/scn_/);
  const sceneId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  const count = (where = "true") =>
    sql(
      `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${sceneId}' and coalesce((e->>'isDeleted')::bool,false)=false and ${where}`,
    );

  // sticky note: N, click, type (the tool mounts once the editor is ready)
  await page.getByTestId("toolbar-sticky").waitFor({ state: "attached" });
  await page.mouse.click(700, 500);
  await page.keyboard.press("n");
  await page.mouse.click(400, 350);
  await page.keyboard.type("Ship it");
  await page.keyboard.press("Escape");
  await expect
    .poll(() => count(`e->'customData'->'sabbora'->>'kind'='sticky'`), { timeout: 15_000 })
    .toBe("1");
  await expect.poll(() => count(`e->>'text'='Ship it'`)).toBe("1");

  // library: add the note to the library, then find it by its text
  await page.mouse.click(400, 350);
  await page.keyboard.press("Alt+L");
  // the "+" itself pulses forever and takes no clicks: click its tile
  await page.locator(".library-unit:has(.library-unit__adder)").first().click();
  await page.getByTestId("library-search-input").fill("ship");
  await expect(page.getByTestId("library-search-results").getByRole("button")).toHaveCount(1);
  await page.getByTestId("library-search-input").fill("nothing-like-this");
  await expect(page.getByTestId("library-search-empty")).toBeVisible();

  // comments: pin on the board, reply, resolve
  await page.getByTestId("sidebar-tab-comments").click();
  await page.getByTestId("comment-add").click();
  await page.mouse.click(250, 500);
  await page.getByTestId("comment-input").fill("Is this final?");
  await page
    .getByTestId("comment-draft")
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  await expect(page.getByTestId("comment-thread")).toHaveCount(1);
  await expect(page.getByTestId("comment-pin")).toHaveCount(1);
  await page.getByTestId("comment-reply").fill("Yes");
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByTestId("comment")).toHaveCount(2);
  expect(
    sql(
      `select count(*) from comments c join comment_threads t on t.id=c.thread_id where t.scene_id='${sceneId}'`,
    ),
  ).toBe("2");
  await page.getByTestId("comment-resolve").click();
  await expect(page.getByTestId("comment-pin")).toHaveCount(0);
  await expect
    .poll(() =>
      sql(
        `select count(*) from comment_threads where scene_id='${sceneId}' and resolved_at is not null`,
      ),
    )
    .toBe("1");

  // notes and stickies are one kind of note: the sticky is listed, then becomes a full note
  await page.getByTestId("sidebar-tab-notes").click();
  await expect(page.getByTestId("sticky-card")).toHaveCount(1);
  await page.getByTestId("sticky-make-note").click();
  await expect(page.getByTestId("note-card")).toHaveCount(1);
  await expect(page.getByTestId("note-on-board")).toBeVisible();
  await expect(page.getByTestId("sticky-card")).toHaveCount(0);
  await expect
    .poll(() => sql(`select body from scene_notes where scene_id='${sceneId}'`))
    .toBe("Ship it");

  // presentation: a frame from the selection, present, leave with Esc
  await page.mouse.click(400, 350);
  await page.getByTestId("sidebar-tab-presentation").click();
  await page.getByTestId("frame-from-selection").click();
  await expect(page.getByTestId("slide")).toHaveCount(1);
  await page.getByTestId("present-start").click();
  await expect(page.getByTestId("present-counter")).toHaveText("1 / 1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("present-bar")).toHaveCount(0);
  await expect.poll(() => count(`e->>'type'='frame'`)).toBe("1");
  expect(errors).toEqual([]);
});
