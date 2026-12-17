// MCP server (ADR 0034): a personal access token from the account page drives the board over MCP;
// an open editor shows the result live and renders the Markdown and Mermaid blocks it added.
import { expect, type Page, test } from "@playwright/test";
import { loginAs, sql } from "./helpers.ts";

async function newToken(page: Page, name: string, access: "Read and write" | "Read only") {
  await page.goto("/account");
  await page.getByPlaceholder("Claude on my laptop").fill(name);
  await page.getByLabel("Access").selectOption({ label: access });
  await page.getByRole("button", { name: "Create token" }).click();
  const token = (await page.getByTestId("new-token-value").textContent())?.trim() ?? "";
  expect(token).toMatch(/^sab_/);
  return token;
}

/** one MCP tool call over Streamable HTTP; returns the parsed text result (or the error text) */
async function call(page: Page, token: string, name: string, args: Record<string, unknown>) {
  const res = await page.request.post("/api/mcp", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    result: { isError?: boolean; content: { type: string; text?: string }[] };
  };
  const text = body.result.content[0]?.text ?? "";
  return {
    error: body.result.isError ? text : null,
    value: body.result.isError ? null : JSON.parse(text),
  };
}

test("a token drives a board over MCP: shapes, Mermaid, Markdown, live in the open editor", async ({
  page,
  browser,
}) => {
  await loginAs(page, "carol");
  const token = await newToken(page, "e2e write", "Read and write");
  await expect(page.getByTestId("token").filter({ hasText: "e2e write" })).toBeVisible();

  // no token, no entry
  expect((await page.request.post("/api/mcp", { data: {} })).status()).toBe(401);

  const { value: who } = await call(page, token, "whoami", {});
  expect(who).toMatchObject({ name: "Carol Engineer", access: "write" });
  const { value: board } = await call(page, token, "create_board", { title: "From MCP" });
  expect(board.id).toMatch(/^scn_/);

  // the editor is open while the assistant draws
  await page.goto(`/s/${board.id}`);
  await expect(page.getByTestId("save-status")).toHaveText("Saved");

  const { value: drawn } = await call(page, token, "add_shapes", {
    board_id: board.id,
    shapes: [
      { type: "rectangle", ref: "a", x: 0, y: 0, width: 180, height: 80, text: "Start" },
      { type: "ellipse", ref: "b", x: 320, y: 0, width: 160, height: 80, text: "Ship" },
      { type: "arrow", from_ref: "a", to_ref: "b" },
    ],
  });
  expect(drawn.created).toHaveLength(3);
  await call(page, token, "add_diagram", {
    board_id: board.id,
    kind: "mermaid",
    source: "flowchart LR\n  A[Idea] --> B[Ship]",
    x: 0,
    y: 200,
  });
  await call(page, token, "add_markdown", {
    board_id: board.id,
    markdown: "## Tasks\n- [x] token\n- [ ] ship",
    x: 600,
    y: 0,
  });

  // the open editor rendered both blocks and saved their pictures
  await expect
    .poll(
      () =>
        sql(
          `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${board.id}' and e->'customData'->>'kind'='rich-block' and e->>'fileId' is not null and e->'customData'->>'pending' is null`,
        ),
      { timeout: 30_000 },
    )
    .toBe("2");
  await expect
    .poll(() => sql(`select count(*) from scene_files where scene_id='${board.id}'`))
    .toBe("2");

  // the assistant reads it back, moves a shape, and its label follows
  const { value: seen } = await call(page, token, "get_board", { board_id: board.id });
  const start = seen.elements.find((e: { label?: string }) => e.label === "Start");
  expect(seen.elements.filter((e: { type: string }) => e.type === "markdown")).toHaveLength(2);
  await call(page, token, "update_elements", {
    board_id: board.id,
    updates: [{ id: start.id, x: 40, text: "Begin" }],
  });
  const { value: after } = await call(page, token, "get_board", { board_id: board.id });
  expect(after.elements.find((e: { id: string }) => e.id === start.id)).toMatchObject({
    x: 40,
    label: "Begin",
  });

  // someone else's board is out of reach, and a read-only token can't draw
  const dave = await browser.newContext();
  const davePage = await dave.newPage();
  await loginAs(davePage, "dave");
  const readOnly = await newToken(davePage, "e2e read", "Read only");
  expect((await call(davePage, readOnly, "get_board", { board_id: board.id })).error).toMatch(
    /not found/,
  );
  const { value: own } = await call(davePage, token, "whoami", {});
  expect(own.name).toBe("Carol Engineer"); // the token, not the browser session, says who it is
  expect((await call(davePage, readOnly, "create_board", { title: "x" })).error).toMatch(
    /read-only/,
  );

  // revoking ends it
  await davePage
    .getByTestId("token")
    .filter({ hasText: "e2e read" })
    .getByRole("button", { name: "Revoke" })
    .click();
  await expect(davePage.getByTestId("token").filter({ hasText: "e2e read" })).toHaveCount(0);
  const revoked = await davePage.request.post("/api/mcp", {
    headers: { authorization: `Bearer ${readOnly}`, "content-type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(revoked.status()).toBe(401);
  await dave.close();
});

// a tiny valid PNG (4×2, one colour), base64
const PNG_4x2 =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGPITL0NRwzIHACpMg1JwRzHxwAAAABJRU5ErkJggg==";

test("images in Markdown (ADR 0038): board images render in blocks and notes, outside ones never load", async ({
  page,
}) => {
  await loginAs(page, "carol");
  const token = await newToken(page, "e2e images", "Read and write");
  const { value: board } = await call(page, token, "create_board", { title: "Images" });

  // upload without placing: the result is Markdown for the image
  const { value: up } = await call(page, token, "upload_image", {
    board_id: board.id,
    data_base64: PNG_4x2,
    mime_type: "image/png",
    place: false,
    name: "dot",
  });
  expect(up.markdown).toBe(`![dot](${up.path})`);
  expect(
    (
      await call(page, token, "upload_image", {
        board_id: board.id,
        data_base64: PNG_4x2,
        mime_type: "image/png",
      })
    ).error,
  ).toMatch(/x and y/);

  const outside: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("example.com")) outside.push(r.url());
  });
  await call(page, token, "add_markdown", {
    board_id: board.id,
    x: 0,
    y: 0,
    markdown: `# Pic\n${up.markdown}\n\n![cat](https://example.com/cat.png)`,
  });
  await call(page, token, "add_note", {
    board_id: board.id,
    markdown: `${up.markdown}\n\n![x](https://example.com/x.png)`,
  });

  // the open editor renders the block (its SVG carries the image) and saves it
  await page.goto(`/s/${board.id}`);
  await expect
    .poll(
      () =>
        sql(
          `select count(*) from scenes, jsonb_array_elements(data->'elements') e where id='${board.id}' and e->'customData'->>'kind'='rich-block' and e->>'fileId' is not null and e->'customData'->>'pending' is null`,
        ),
      { timeout: 30_000 },
    )
    .toBe("1");

  await page.getByTestId("notes-button").click();
  const note = page.getByTestId("note-card");
  await expect(note.locator("img.md-img")).toHaveAttribute("src", up.path);
  await expect(note.locator(".md-img-blocked")).toHaveText("[image: x]");
  expect(outside).toEqual([]);
});

test("MCP knows the space (ADR 0039): boxes, placement beside, explanations, prompts", async ({
  page,
}) => {
  await loginAs(page, "dave");
  const token = await newToken(page, "e2e layout", "Read and write");
  const { value: board } = await call(page, token, "create_board", { title: "Layout" });

  const { value: empty } = await call(page, token, "get_board", { board_id: board.id });
  expect(empty.space.empty).toBe(true);

  const { value: drawn } = await call(page, token, "add_shapes", {
    board_id: board.id,
    shapes: [{ type: "rectangle", ref: "a", x: 0, y: 0, width: 200, height: 100, text: "API" }],
  });
  const box = drawn.created[0];
  expect(box).toMatchObject({ x: 0, y: 0, width: 200, height: 100 });

  // a second drawing placed beside the first, never on top of it
  const { value: beside } = await call(page, token, "add_shapes", {
    board_id: board.id,
    at: { beside: box.id, side: "below", gap: 40 },
    shapes: [{ type: "rectangle", x: 0, y: 0, width: 200, height: 100, text: "DB" }],
  });
  expect(beside.created[0].y).toBeGreaterThanOrEqual(140);

  // an explanation beside the API box, with an arrow bound to it
  const { value: why } = await call(page, token, "add_explanation", {
    board_id: board.id,
    element_id: box.id,
    markdown: "**API**: the only way in",
  });
  expect(why.x).toBeGreaterThanOrEqual(200);
  expect(why.arrow_id).toBeTruthy();

  const { value: after } = await call(page, token, "get_board", { board_id: board.id });
  expect(after.space.empty).toBe(false);
  expect(after.space.bounds.width).toBeGreaterThan(200);

  // the workflows ("skills") are listed as MCP prompts
  const res = await page.request.post("/api/mcp", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    data: { jsonrpc: "2.0", id: 1, method: "prompts/list", params: {} },
  });
  const names = (
    (await res.json()) as { result: { prompts: { name: string }[] } }
  ).result.prompts.map((p) => p.name);
  expect(names).toEqual(
    expect.arrayContaining(["explain_with_drawings", "draw_architecture", "review_board"]),
  );
});
