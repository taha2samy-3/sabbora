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

/**
 * Makes sure the dev Keycloak has `username` in `group`, using kcadm inside the keycloak
 * container (test-only). Returns a one-line report of what Keycloak had before.
 * Background: on CI, Keycloak (Postgres-backed, realm import) sometimes issues a user's tokens
 * with no groups claim for the whole run; this tells us whether the membership itself was lost.
 */
export function ensureKeycloakGroup(username: string, group: string): string {
  const script = `set -e
K=/opt/keycloak/bin/kcadm.sh
C="--config /tmp/kcadm.config"
$K config credentials $C --server http://localhost:8080/idp --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1
uid=$($K get users $C -r sabbora -q username="$1" -q exact=true --fields id --format csv --noquotes)
gid=$($K get groups $C -r sabbora -q search="$2" -q exact=true --fields id --format csv --noquotes | head -1)
before=$($K get users/$uid/groups $C -r sabbora --fields name --format csv --noquotes | tr '\\n' ',')
echo "keycloak groups of $1 before: [$before]"
if ! echo ",$before" | grep -q ",$2,"; then
  $K update users/$uid/groups/$gid $C -r sabbora -s realm=sabbora -s userId=$uid -s groupId=$gid -n
  echo "re-added $1 to $2"
fi`;
  return execFileSync(
    "docker",
    ["compose", "exec", "-T", "keycloak", "sh", "-s", username, group],
    {
      cwd: new URL("../../../", import.meta.url).pathname,
      encoding: "utf8",
      input: script,
    },
  )
    .trim()
    .replace(/\n/g, " · ");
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
