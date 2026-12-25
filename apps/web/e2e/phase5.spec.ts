import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers.ts";

test("phase 5: PDF++ magic-byte check & annotations, Web Clipper PAT, Smart Related, and SM-2 review", async ({
  page,
}) => {
  await loginAs(page, "alice");
  const origin = new URL(page.url()).origin;

  // 1. Create a write PAT for Web Clipper
  await page.goto("/account");
  await page.getByLabel("Name").fill("clip-test");
  await page.getByRole("button", { name: /create/i }).click();
  const rawToken =
    (await page.locator("code").filter({ hasText: /^sab_/ }).first().textContent())?.trim() ?? "";
  expect(rawToken).toMatch(/^sab_/);

  // 2. Web Clipper creates a Doc with source_url and #review flashcards
  const clipRes = await page.request.post("/api/clip", {
    headers: {
      authorization: `Bearer ${rawToken}`,
      "content-type": "application/json",
    },
    data: {
      url: "https://example.com/bff-guide",
      title: "BFF Clip Guide",
      markdown:
        "Q: Why BFF?\nA: Keeps JWTs out of the browser.\n\nEnvoy ExtAuthz :: Validates sessions\n",
      tags: ["clipped", "review"],
    },
  });
  expect(clipRes.status()).toBe(201);
  const { id: clipId } = (await clipRes.json()) as { id: string };

  // 3. Smart Connections returns JSON cleanly
  const relRes = await page.request.get(`/api/scenes/${clipId}/related`);
  expect(relRes.ok()).toBe(true);
  const relJson = (await relRes.json()) as { model: string; related: unknown[] };
  expect(relJson.model).toBeTruthy();

  // 4. SM-2 Spaced Repetition extracts flashcards and advances card on rating
  await page.goto("/review");
  await expect(page.getByTestId("review-card")).toBeVisible();
  await page.getByTestId("review-reveal").click();
  await page.getByRole("button", { name: "Good" }).click();

  // 5. PDF++ upload rejects invalid bytes, accepts %PDF-, and stores page citations
  await page.goto("/");
  await page.waitForURL(/\/spaces\/spc_/);
  const spaceId = new URL(page.url()).pathname.split("/spaces/")[1]?.split(/[?#]/)[0] ?? "";
  expect(spaceId).toMatch(/^spc_/);
  const badRes = await page.request.post("/api/pdfs", {
    headers: { origin },
    multipart: {
      spaceId,
      file: { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") },
    },
  });
  expect(badRes.status()).toBe(400);

  const validPdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  const okPdfRes = await page.request.post("/api/pdfs", {
    headers: { origin },
    multipart: {
      spaceId,
      title: "Keycloak Book",
      file: { name: "kc.pdf", mimeType: "application/pdf", buffer: validPdf },
    },
  });
  expect(okPdfRes.status()).toBe(201);
  const { id: pdfId } = (await okPdfRes.json()) as { id: string };

  const annRes = await page.request.post(`/api/pdfs/${pdfId}/annotations`, {
    headers: { origin, "content-type": "application/json" },
    data: { page: 297, quote: "Avoid implicit flow", note: "Use Auth Code + PKCE" },
  });
  expect(annRes.status()).toBe(201);
  expect(((await annRes.json()) as { citation: string }).citation).toBe(
    `[p.297](/pdf/${pdfId}#page=297)`,
  );
  await page.goto(`/pdf/${pdfId}`);
  await expect(page.getByTestId("pdf-annotation")).toContainText("Avoid implicit flow");
});
