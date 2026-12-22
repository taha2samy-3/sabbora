import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";

export async function loginAs(page: Page, username: string, password = "password") {
  await page.goto("/");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/spaces\/spc_/);
}

/** Reads one value from Postgres in the compose stack (test assertions only). */
export function sql(query: string): string {
  return execFileSync(
    "docker",
    ["compose", "exec", "-T", "postgres", "psql", "-U", "sabbora", "-d", "sabbora", "-tAc", query],
    {
      cwd: new URL("../../../", import.meta.url).pathname,
      encoding: "utf8",
    },
  ).trim();
}

/** Chrome's File System Access picker can't be driven by Playwright; force Excalidraw's <input type=file> fallback. */
export async function useFileInputFallback(page: Page) {
  await page.addInitScript(() => {
    // biome-ignore lint/suspicious/noExplicitAny: test-only override
    delete (Window.prototype as any).showOpenFilePicker;
    // biome-ignore lint/suspicious/noExplicitAny: test-only override
    delete (window as any).showOpenFilePicker;
  });
}

/** opens the board sidebar on its Notes tab (plan 0001: one sidebar for search, library and notes) */
export async function openNotes(page: Page) {
  await page.getByTestId("sidebar-toggle").click();
  await page.getByTestId("sidebar-tab-notes").click();
  await page.getByTestId("notes-panel").waitFor();
}
