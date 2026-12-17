// mise run teams:package — the Teams app package to upload (ADR 0033): manifest + icons, zipped.
// Reads APP_URL (https) and TEAMS_APP_ID from the environment; makes an id when there is none.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildManifest } from "../src/lib/teams.ts";
import { icons, zip } from "../src/lib/teams-package.ts";

const out = resolve(process.argv[2] ?? "dist/teams");
const appUrl = process.env.APP_URL ?? "";
let appId = process.env.TEAMS_APP_ID ?? "";
const version = process.env.TEAMS_APP_VERSION || "1.0.0";
if (!appId) {
  appId = randomUUID();
  console.log(`TEAMS_APP_ID was empty; using ${appId}. Put it in .env to keep the same app.`);
}

const manifest = buildManifest({ appId, appUrl, version });
const { color, outline } = icons();
const files = [
  { name: "manifest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
  { name: "color.png", data: color },
  { name: "outline.png", data: outline },
];
mkdirSync(out, { recursive: true });
for (const f of files) writeFileSync(resolve(out, f.name), f.data);
const pkg = resolve(out, "sabbora-teams.zip");
writeFileSync(pkg, zip(files));
console.log(`Teams app package: ${pkg}`);
console.log(
  "Upload it in Teams (Apps → Manage your apps → Upload an app) or the Teams admin center.",
);
console.log("Set TEAMS_ENABLED=true on the server so Teams may show the app.");
