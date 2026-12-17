// Copies Excalidraw's fonts, plus the Arabic fonts we pair with them (ADR 0025), into public/ so the
// editor never fetches fonts from a CDN (self-hosted / air-gapped installs, ADR 0022).
// Runs before `next dev` and `next build`.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// the package doesn't export ./package.json: walk up from its entry file
let pkgDir = dirname(require.resolve("@excalidraw/excalidraw"));
while (!existsSync(join(pkgDir, "package.json"))) pkgDir = dirname(pkgDir);
const arabicDir = dirname(require.resolve("@fontsource/ibm-plex-sans-arabic/index.css"));
const arabicVersion = JSON.parse(readFileSync(join(arabicDir, "package.json"), "utf8")).version;
// a handwritten Arabic for the hand-drawn fonts and the Hand look of Markdown blocks
const handDir = dirname(require.resolve("@fontsource/marhey/index.css"));
const handVersion = JSON.parse(readFileSync(join(handDir, "package.json"), "utf8")).version;
const version = `${JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version}+plex-arabic-${arabicVersion}+marhey-${handVersion}`;
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "excalidraw");
const stamp = join(target, ".version");

if (existsSync(stamp) && readFileSync(stamp, "utf8") === version) process.exit(0);
cpSync(join(pkgDir, "dist", "prod", "fonts"), join(target, "fonts"), { recursive: true });
for (const weight of [400, 700]) {
  cpSync(
    join(arabicDir, "files", `ibm-plex-sans-arabic-arabic-${weight}-normal.woff2`),
    join(target, "fonts", "PlexArabic", `PlexArabic-${weight}.woff2`),
  );
  // its Latin half: the "clean" look of Markdown blocks
  cpSync(
    join(arabicDir, "files", `ibm-plex-sans-arabic-latin-${weight}-normal.woff2`),
    join(target, "fonts", "PlexArabic", `PlexLatin-${weight}.woff2`),
  );
}
for (const weight of [400, 700])
  cpSync(
    join(handDir, "files", `marhey-arabic-${weight}-normal.woff2`),
    join(target, "fonts", "Marhey", `Marhey-${weight}.woff2`),
  );
writeFileSync(stamp, version);
console.log(`[assets] copied fonts (${version}) → public/excalidraw/fonts`);
