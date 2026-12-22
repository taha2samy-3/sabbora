// Extracts full-text search entries (Arabic + English) and cross-board links (backlinks/graph)
// whenever a board is saved or edited via MCP. Extraction helpers are pure and unit tested.
import { type DbLike, schema } from "@sabbora/db";
import { batchSceneAccess } from "@sabbora/db/access";
import { newId } from "@sabbora/shared";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { parseBoardLink } from "./board-links.ts";
import { getEnv } from "./env.ts";

export type SearchDoc = {
  itemKey: string;
  elementId: string | null;
  sourceKind: "title" | "text" | "markdown" | "note";
  content: string;
};

/** Narrows a set of board ids further, e.g. to a token's scope (identity when absent). */
export type SceneFilter = (sceneIds: string[]) => Promise<Set<string>>;

export type ExtractedLink = {
  fromElementId: string | null;
  toSceneId: string;
  toElementId: string | null;
  kind: "board" | "element" | "note";
};

const MD_LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/** Extract searchable text from a board's title and live elements. */
export function extractSearchDocs(title: string, elements: readonly unknown[]): SearchDoc[] {
  const docs: SearchDoc[] = [];
  if (title.trim()) {
    docs.push({ itemKey: "title", elementId: null, sourceKind: "title", content: title.trim() });
  }
  for (const raw of elements) {
    const e = raw as {
      id?: string;
      type?: string;
      isDeleted?: boolean;
      text?: string;
      customData?: { kind?: string; source?: string };
    };
    if (!e?.id || e.isDeleted) continue;
    if (e.type === "text" && typeof e.text === "string" && e.text.trim()) {
      docs.push({
        itemKey: `el:${e.id}`,
        elementId: e.id,
        sourceKind: "text",
        content: e.text.trim().slice(0, 10_000),
      });
    } else if (e.customData?.kind === "rich-block" && typeof e.customData.source === "string") {
      const s = e.customData.source.trim();
      if (s) {
        docs.push({
          itemKey: `md:${e.id}`,
          elementId: e.id,
          sourceKind: "markdown",
          content: s.slice(0, 50_000),
        });
      }
    }
  }
  return docs;
}

/** Extract internal board/element links from elements (links + Markdown) and notes. */
export function extractBoardLinks(
  sceneId: string,
  elements: readonly unknown[],
  notes: readonly { id: string; body: string }[] = [],
  origin = "https://sabbora.local",
): ExtractedLink[] {
  const seen = new Set<string>();
  const out: ExtractedLink[] = [];
  const push = (fromElementId: string | null, href: string, kindFallback: "board" | "note") => {
    const parsed = parseBoardLink(href, origin);
    if (!parsed || parsed.sceneId === sceneId) return;
    const key = `${fromElementId ?? ""}|${parsed.sceneId}|${parsed.elementId ?? ""}|${kindFallback}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      fromElementId,
      toSceneId: parsed.sceneId,
      toElementId: parsed.elementId ?? null,
      kind: parsed.elementId ? "element" : kindFallback,
    });
  };
  for (const raw of elements) {
    const e = raw as {
      id?: string;
      isDeleted?: boolean;
      link?: string | null;
      customData?: { kind?: string; source?: string };
    };
    if (!e?.id || e.isDeleted) continue;
    if (typeof e.link === "string" && e.link) push(e.id, e.link, "board");
    if (e.customData?.kind === "rich-block" && typeof e.customData.source === "string") {
      for (const m of e.customData.source.matchAll(MD_LINK_RE)) {
        if (m[1]) push(e.id, m[1], "board");
      }
    }
  }
  for (const n of notes) {
    for (const m of n.body.matchAll(MD_LINK_RE)) {
      if (m[1]) push(null, m[1], "note");
    }
  }
  return out;
}

/** Rebuild a board's search index and outgoing backlink rows (best-effort, non-blocking). */
export async function reindexScene(db: DbLike, sceneId: string): Promise<void> {
  const [scene] = await db
    .select({ title: schema.scenes.title, data: schema.scenes.data })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.id, sceneId), isNull(schema.scenes.deletedAt)))
    .limit(1);
  if (!scene) return;
  const notes = await db
    .select({ id: schema.sceneNotes.id, body: schema.sceneNotes.body })
    .from(schema.sceneNotes)
    .where(eq(schema.sceneNotes.sceneId, sceneId));

  const docs = extractSearchDocs(scene.title, scene.data.elements);
  for (const n of notes) {
    if (n.body.trim()) {
      docs.push({
        itemKey: `note:${n.id}`,
        elementId: null,
        sourceKind: "note",
        content: n.body.trim().slice(0, 20_000),
      });
    }
  }

  const origin = getEnv().APP_URL;
  const links = extractBoardLinks(sceneId, scene.data.elements, notes, origin);

  await db.transaction(async (tx) => {
    await tx.delete(schema.sceneSearchIndex).where(eq(schema.sceneSearchIndex.sceneId, sceneId));
    if (docs.length) {
      await tx.insert(schema.sceneSearchIndex).values(
        docs.map((d) => ({
          sceneId,
          itemKey: d.itemKey,
          elementId: d.elementId,
          sourceKind: d.sourceKind,
          content: d.content,
          updatedAt: new Date(),
        })),
      );
    }
    await tx.delete(schema.sceneLinks).where(eq(schema.sceneLinks.fromSceneId, sceneId));
    if (links.length) {
      const targetIds = [...new Set(links.map((l) => l.toSceneId))];
      const existingTargets = await tx
        .select({ id: schema.scenes.id })
        .from(schema.scenes)
        .where(and(inArray(schema.scenes.id, targetIds), isNull(schema.scenes.deletedAt)));
      const valid = new Set(existingTargets.map((t) => t.id));
      const rows = links.filter((l) => valid.has(l.toSceneId));
      if (rows.length) {
        await tx.insert(schema.sceneLinks).values(
          rows.map((l) => ({
            id: newId("sceneLink"),
            fromSceneId: sceneId,
            fromElementId: l.fromElementId,
            toSceneId: l.toSceneId,
            toElementId: l.toElementId,
            kind: l.kind,
            updatedAt: new Date(),
          })),
        );
      }
    }
  });
}

/** Search across board titles, text elements, Markdown blocks, and notes (Arabic + English). */
export async function searchContentForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
  query: string,
  limit = 30,
  allow?: SceneFilter,
) {
  const q = query.trim();
  if (!q) return [];
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db
    .select({
      sceneId: schema.sceneSearchIndex.sceneId,
      sceneTitle: schema.scenes.title,
      elementId: schema.sceneSearchIndex.elementId,
      sourceKind: schema.sceneSearchIndex.sourceKind,
      content: schema.sceneSearchIndex.content,
    })
    .from(schema.sceneSearchIndex)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.sceneSearchIndex.sceneId))
    .where(
      and(
        isNull(schema.scenes.deletedAt),
        sql`(to_tsvector('simple', ${schema.sceneSearchIndex.content}) @@ plainto_tsquery('simple', ${q}) OR ${schema.sceneSearchIndex.content} ILIKE ${like})`,
      ),
    )
    .limit(Math.min(limit * 4, 200));

  const access = await batchSceneAccess(
    db,
    user,
    rows.map((r) => r.sceneId),
    getEnv().MAX_LINK_ROLE,
  );
  const scoped = allow ? await allow([...access.keys()]) : null;
  return rows
    .filter((r) => access.has(r.sceneId) && (!scoped || scoped.has(r.sceneId)))
    .slice(0, limit)
    .map((r) => ({
      board_id: r.sceneId,
      board_title: r.sceneTitle,
      element_id: r.elementId,
      kind: r.sourceKind,
      snippet: r.content.slice(0, 240),
      url: r.elementId ? `/s/${r.sceneId}?el=${r.elementId}` : `/s/${r.sceneId}`,
    }));
}

/** Backlinks pointing to `sceneId` (only from boards the user can view). */
export async function getBacklinksForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
  sceneId: string,
  allow?: SceneFilter,
) {
  const rows = await db
    .select({
      fromSceneId: schema.sceneLinks.fromSceneId,
      fromTitle: schema.scenes.title,
      fromElementId: schema.sceneLinks.fromElementId,
      toElementId: schema.sceneLinks.toElementId,
      kind: schema.sceneLinks.kind,
    })
    .from(schema.sceneLinks)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.sceneLinks.fromSceneId))
    .where(and(eq(schema.sceneLinks.toSceneId, sceneId), isNull(schema.scenes.deletedAt)));
  const access = await batchSceneAccess(
    db,
    user,
    rows.map((r) => r.fromSceneId),
    getEnv().MAX_LINK_ROLE,
  );
  const scoped = allow ? await allow([...access.keys()]) : null;
  return rows
    .filter((r) => access.has(r.fromSceneId) && (!scoped || scoped.has(r.fromSceneId)))
    .map((r) => ({
      from_board_id: r.fromSceneId,
      from_board_title: r.fromTitle,
      from_element_id: r.fromElementId,
      to_element_id: r.toElementId,
      kind: r.kind,
      url: r.fromElementId ? `/s/${r.fromSceneId}?el=${r.fromElementId}` : `/s/${r.fromSceneId}`,
    }));
}

export const GRAPH_MAX_NODES = 500;
const GRAPH_PAGE = 500;
const GRAPH_MAX_SCANNED = 20_000;
const GRAPH_MAX_EDGES = 5_000;

/**
 * The link graph between boards the user can open (nodes + directed edges). Boards are
 * walked newest first in pages, keeping only accessible ones, until GRAPH_MAX_NODES are
 * found; edges are then read only between those nodes. Same answer for the same data.
 */
export async function getGraphForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
  allow?: SceneFilter,
) {
  const nodes: { id: string; title: string }[] = [];
  // keyset paging: (updatedAt, id) of the last board seen
  const at: { cursor: { updatedAt: Date; id: string } | null } = { cursor: null };
  let scanned = 0;
  let exhausted = false;
  while (nodes.length < GRAPH_MAX_NODES && scanned < GRAPH_MAX_SCANNED) {
    const after = at.cursor;
    const page = await db
      .select({
        id: schema.scenes.id,
        title: schema.scenes.title,
        updatedAt: schema.scenes.updatedAt,
      })
      .from(schema.scenes)
      .where(
        and(
          isNull(schema.scenes.deletedAt),
          after
            ? or(
                lt(schema.scenes.updatedAt, after.updatedAt),
                and(eq(schema.scenes.updatedAt, after.updatedAt), lt(schema.scenes.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(schema.scenes.updatedAt), desc(schema.scenes.id))
      .limit(GRAPH_PAGE);
    scanned += page.length;
    const last = page.at(-1);
    if (last) at.cursor = { updatedAt: last.updatedAt, id: last.id };
    const access = await batchSceneAccess(
      db,
      user,
      page.map((p) => p.id),
      getEnv().MAX_LINK_ROLE,
    );
    let ok = page.filter((p) => access.has(p.id));
    if (allow && ok.length) {
      const scoped = await allow(ok.map((p) => p.id));
      ok = ok.filter((p) => scoped.has(p.id));
    }
    for (const p of ok.slice(0, GRAPH_MAX_NODES - nodes.length))
      nodes.push({ id: p.id, title: p.title });
    if (page.length < GRAPH_PAGE) {
      exhausted = true;
      break;
    }
  }
  const nodeIds = nodes.map((n) => n.id);
  const links = nodeIds.length
    ? await db
        .select({
          from: schema.sceneLinks.fromSceneId,
          to: schema.sceneLinks.toSceneId,
          kind: schema.sceneLinks.kind,
        })
        .from(schema.sceneLinks)
        .where(
          and(
            inArray(schema.sceneLinks.fromSceneId, nodeIds),
            inArray(schema.sceneLinks.toSceneId, nodeIds),
          ),
        )
        .orderBy(asc(schema.sceneLinks.fromSceneId), asc(schema.sceneLinks.toSceneId))
        .limit(GRAPH_MAX_EDGES)
    : [];
  return {
    nodes,
    edges: links,
    truncated: !exhausted || links.length === GRAPH_MAX_EDGES,
  };
}
