// Icons and logos (ADR 0041): search an Iconify API and download SVGs on the server.
// The SVG then goes through the normal image checks (storeImage) before it reaches a board.
import "server-only";
import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import { isIconName, rankIcons } from "./icons-core.ts";

const MAX_SVG_BYTES = 512 * 1024;

function base() {
  const url = getEnv().ICON_SOURCE_URL;
  if (!url) throw new HttpError(404, "icons are off on this instance (ICON_SOURCE_URL)");
  return url;
}

async function get(url: string) {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(
    (e: unknown) => {
      throw new HttpError(502, `icon service unreachable: ${(e as Error).message}`);
    },
  );
  if (!res.ok)
    throw new HttpError(res.status === 404 ? 404 : 502, `icon service answered ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_SVG_BYTES * 4) throw new HttpError(413, "answer too big");
  return text;
}

type Collections = Record<string, { name?: string; license?: { title?: string; spdx?: string } }>;

export async function searchIcons(
  query: string,
  limit = 12,
  style: "color" | "mono" | "any" = "any",
) {
  const url = `${base()}/search?query=${encodeURIComponent(query)}&limit=96`;
  const body = JSON.parse(await get(url)) as { icons?: string[]; collections?: Collections };
  const sets = body.collections ?? {};
  return rankIcons(body.icons ?? [], query, style)
    .slice(0, limit)
    .map((h) => ({
      icon: h.icon,
      set: sets[h.set]?.name ?? h.set,
      color: h.color,
      license: sets[h.set]?.license?.spdx ?? sets[h.set]?.license?.title ?? null,
    }));
}

/** the SVG of `set:name`, sized so its width/height attributes are numbers */
export async function iconSvg(icon: string, size = 256) {
  if (!isIconName(icon)) throw new HttpError(400, `not an icon name: ${icon} (use set:name)`);
  const [set, name] = icon.split(":");
  const svg = await get(`${base()}/${set}/${name}.svg?height=${Math.round(size)}`);
  if (!svg.trimStart().startsWith("<svg") || svg.length > MAX_SVG_BYTES)
    throw new HttpError(422, `${icon} did not come back as an SVG`);
  return new TextEncoder().encode(svg);
}
