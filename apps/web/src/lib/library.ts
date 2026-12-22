// A person's Excalidraw library on the server (ADR 0041): read, save from the editor, install
// from the catalog or an allowed URL, remove. Downloads happen here, never in the browser:
// https only, allowed hosts only, no redirects, a size cap and a timeout.
import "server-only";
import { type DbLike, schema } from "@sabbora/db";
import { eq, sql } from "drizzle-orm";
import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import {
  addItems,
  type CatalogEntry,
  type LibraryItem,
  type LibrarySource,
  MAX_LIBRARY_BYTES,
  mergeLibrarySave,
  parseCatalog,
  parseLibraryFile,
} from "./library-core.ts";

export type Library = {
  items: LibraryItem[];
  sources: Record<string, LibrarySource>;
  version: number;
};

const T = schema.userLibraries;

export async function getLibrary(db: DbLike, userId: string): Promise<Library> {
  const [row] = await db.select().from(T).where(eq(T.userId, userId)).limit(1);
  return {
    items: (row?.items ?? []) as LibraryItem[],
    sources: (row?.sources ?? {}) as Record<string, LibrarySource>,
    version: row?.version ?? 0,
  };
}

/** item id → the name of the library it was installed from */
export function sourceIndex(lib: Library) {
  const m = new Map<string, string>();
  for (const s of Object.values(lib.sources)) for (const id of s.itemIds) m.set(id, s.name);
  return m;
}

/** changes the library under a row lock, so the editor and the AI never overwrite each other */
export async function updateLibrary<R>(
  db: DbLike,
  userId: string,
  fn: (lib: Library) => { lib: Omit<Library, "version">; result: R },
): Promise<{ result: R; version: number }> {
  return db.transaction(async (tx) => {
    await tx.insert(T).values({ userId }).onConflictDoNothing();
    const [row] = await tx.select().from(T).where(eq(T.userId, userId)).for("update");
    const { lib, result } = fn({
      items: (row?.items ?? []) as LibraryItem[],
      sources: (row?.sources ?? {}) as Record<string, LibrarySource>,
      version: row?.version ?? 0,
    });
    // installed sources only list items that are still there
    const live = new Set(lib.items.map((i) => i.id));
    const sources: Record<string, LibrarySource> = {};
    for (const [k, s] of Object.entries(lib.sources)) {
      const itemIds = s.itemIds.filter((id) => live.has(id));
      if (itemIds.length) sources[k] = { ...s, itemIds };
    }
    const bytes = Buffer.byteLength(JSON.stringify(lib.items));
    if (bytes > MAX_LIBRARY_BYTES)
      throw new HttpError(413, `the library is limited to ${MAX_LIBRARY_BYTES >> 20} MB`);
    const [saved] = await tx
      .update(T)
      .set({
        items: lib.items as Record<string, unknown>[],
        sources,
        version: sql`${T.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(T.userId, userId))
      .returning({ version: T.version });
    return { result, version: saved?.version ?? 0 };
  });
}

/** an editor save: merged with what is there now (see mergeLibrarySave) */
export function saveFromEditor(db: DbLike, userId: string, local: unknown, baseIds: string[]) {
  let items: LibraryItem[];
  try {
    items = parseLibraryFile(local);
  } catch {
    throw new HttpError(400, "invalid library");
  }
  return updateLibrary(db, userId, (lib) => ({
    lib: { items: mergeLibrarySave(lib.items, baseIds, items), sources: lib.sources },
    result: null,
  }));
}

/** hosts the server may download libraries from */
export function allowedHosts() {
  const env = getEnv();
  const hosts = new Set(
    env.LIBRARY_ALLOWED_HOSTS.split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
  if (env.LIBRARY_CATALOG_URL) hosts.add(new URL(env.LIBRARY_CATALOG_URL).host.toLowerCase());
  return hosts;
}

/** GET a JSON file from an allowed https host: no redirects, capped size, 15 s timeout */
export async function fetchAllowedJson(url: string, hosts = allowedHosts()): Promise<unknown> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new HttpError(400, "not a URL");
  }
  const local = u.hostname === "localhost" || u.hostname.endsWith(".localhost");
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local))
    throw new HttpError(400, "libraries are downloaded over https only");
  if (!hosts.has(u.host.toLowerCase()))
    throw new HttpError(
      403,
      `${u.host} is not an allowed library host (an admin can add it to LIBRARY_ALLOWED_HOSTS)`,
    );
  const res = await fetch(u, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/json" },
  }).catch((e: unknown) => {
    throw new HttpError(502, `could not download the library: ${(e as Error).message}`);
  });
  if (!res.ok) throw new HttpError(502, `the library host answered ${res.status}`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_LIBRARY_BYTES) throw new HttpError(413, "the library file is too big");
  const reader = res.body?.getReader();
  if (!reader) throw new HttpError(502, "empty answer");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_LIBRARY_BYTES) {
      await reader.cancel();
      throw new HttpError(413, "the library file is too big");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(422, "the file is not JSON");
  }
}

const PREVIEW_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;

/** a catalog preview picture (png, jpeg or webp only), fetched like library files */
export async function fetchCatalogPreview(catalogId: string) {
  const entry = (await getCatalog()).find((e) => e.id === catalogId);
  const url = catalogPreviewUrl(entry?.preview);
  if (!url) throw new HttpError(404, "no preview");
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(
    () => null,
  );
  if (!res?.ok || !res.body) throw new HttpError(502, "preview unavailable");
  const type = (res.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
  if (!PREVIEW_TYPES.has(type)) throw new HttpError(415, "not a picture");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PREVIEW_BYTES) {
      await reader.cancel();
      throw new HttpError(413, "preview too big");
    }
    chunks.push(value);
  }
  return { bytes: Buffer.concat(chunks), type };
}

let catalogCache: { at: number; url: string; entries: CatalogEntry[] } | null = null;
const CATALOG_TTL_MS = 60 * 60 * 1000;

/** the catalog index, cached for an hour */
export async function getCatalog(): Promise<CatalogEntry[]> {
  const base = getEnv().LIBRARY_CATALOG_URL;
  if (!base) throw new HttpError(404, "no library catalog on this instance (LIBRARY_CATALOG_URL)");
  if (catalogCache && catalogCache.url === base && Date.now() - catalogCache.at < CATALOG_TTL_MS)
    return catalogCache.entries;
  const entries = parseCatalog(await fetchAllowedJson(`${base}/libraries.json`));
  catalogCache = { at: Date.now(), url: base, entries };
  return entries;
}

export const catalogFileUrl = (source: string) =>
  `${getEnv().LIBRARY_CATALOG_URL}/libraries/${source}`;
export const catalogPreviewUrl = (preview?: string) =>
  preview ? `${getEnv().LIBRARY_CATALOG_URL}/libraries/${preview}` : null;

/**
 * Installs a library: a catalog id or source (`author/name.excalidrawlib`), or the URL of a
 * `.excalidrawlib` file on an allowed host (also what the catalog's "Add to Excalidraw" sends).
 */
export async function installLibrary(
  db: DbLike,
  userId: string,
  what: { catalogId?: string; source?: string; url?: string },
) {
  let entry: CatalogEntry | undefined;
  let url = what.url;
  if (what.catalogId || what.source) {
    const catalog = await getCatalog();
    entry = catalog.find((e) => e.id === what.catalogId || e.source === what.source);
    if (!entry) throw new HttpError(404, "no such library in the catalog");
    url = catalogFileUrl(entry.source);
  } else if (url) {
    // a catalog file URL: keep its name and item names
    const base = getEnv().LIBRARY_CATALOG_URL;
    if (base && url.startsWith(`${base}/libraries/`)) {
      const source = url.slice(`${base}/libraries/`.length);
      entry = (await getCatalog().catch(() => [])).find((e) => e.source === source);
    }
  }
  if (!url) throw new HttpError(400, "give catalog_id, source or url");
  let items: LibraryItem[];
  try {
    items = parseLibraryFile(await fetchAllowedJson(url), entry?.itemNames);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, (e as Error).message);
  }
  const name =
    entry?.name ??
    decodeURIComponent(url.split("/").pop() ?? "library").replace(/\.excalidrawlib$/, "");
  const key = entry ? `catalog:${entry.id}` : `url:${url}`;
  const { result, version } = await updateLibrary(db, userId, (lib) => {
    const { items: next, added } = addItems(lib.items, items);
    const prev = lib.sources[key];
    const source: LibrarySource = {
      name,
      url,
      ...(entry ? { catalogId: entry.id } : {}),
      installedAt: Date.now(),
      itemIds: [...(prev?.itemIds ?? []), ...added.map((i) => i.id)],
    };
    return {
      lib: { items: next, sources: { ...lib.sources, [key]: source } },
      result: { added, total: items.length },
    };
  });
  return { name, key, added: result.added, skipped: result.total - result.added.length, version };
}

/** removes items by id, or every item a library brought (by its name, catalog id or key) */
export function removeFromLibrary(
  db: DbLike,
  userId: string,
  what: { itemIds?: string[]; library?: string },
) {
  return updateLibrary(db, userId, (lib) => {
    const drop = new Set(what.itemIds ?? []);
    if (what.library) {
      const q = what.library.toLowerCase();
      const hit = Object.entries(lib.sources).filter(
        ([k, s]) =>
          k.toLowerCase() === q || s.name.toLowerCase() === q || s.catalogId?.toLowerCase() === q,
      );
      if (hit.length === 0) throw new HttpError(404, `no installed library named ${what.library}`);
      for (const [, s] of hit) for (const id of s.itemIds) drop.add(id);
    }
    const items = lib.items.filter((i) => !drop.has(i.id));
    return {
      lib: { items, sources: lib.sources },
      result: { removed: lib.items.length - items.length },
    };
  });
}
