// Extracts full-text search entries (Arabic + English) and cross-board links (backlinks/graph)
// whenever a board is saved or edited via MCP. Extraction helpers are pure and unit tested.
import { type DbLike, schema } from "@sabbora/db";
import { batchSceneAccess } from "@sabbora/db/access";
import { newId } from "@sabbora/shared";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { parseBoardLink } from "./board-links.ts";
import { extractTransclusions, normalizeSearchText } from "./doc-core.ts";
import { getEnv } from "./env.ts";

export type SearchDoc = {
  itemKey: string;
  elementId: string | null;
  sourceKind: "title" | "text" | "markdown" | "note" | "doc";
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

/** Rebuild a board or doc's search index and outgoing backlink rows (best-effort, non-blocking). */
export async function reindexScene(db: DbLike, sceneId: string): Promise<void> {
  const [scene] = await db
    .select({
      kind: schema.scenes.kind,
      title: schema.scenes.title,
      docMd: schema.scenes.docMd,
      properties: schema.scenes.properties,
      data: schema.scenes.data,
    })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.id, sceneId), isNull(schema.scenes.deletedAt)))
    .limit(1);
  if (!scene) return;
  const notes = await db
    .select({ id: schema.sceneNotes.id, body: schema.sceneNotes.body })
    .from(schema.sceneNotes)
    .where(eq(schema.sceneNotes.sceneId, sceneId));

  const docs = extractSearchDocs(scene.title, scene.data.elements);
  if (scene.kind === "doc" && scene.docMd?.trim()) {
    docs.push({
      itemKey: "doc:body",
      elementId: null,
      sourceKind: "doc",
      content: scene.docMd.trim().slice(0, 50_000),
    });
  }
  const propText = Object.entries(scene.properties ?? {})
    .flatMap(([k, v]) =>
      Array.isArray(v) ? v.map((x) => `${k}:${String(x)}`) : [`${k}:${String(v)}`],
    )
    .join(" ")
    .trim();
  if (propText) {
    docs.push({
      itemKey: "doc:props",
      elementId: null,
      sourceKind: scene.kind === "doc" ? "doc" : "title",
      content: propText.slice(0, 4_000),
    });
  }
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
  if (scene.kind === "doc" && scene.docMd) {
    for (const m of scene.docMd.matchAll(MD_LINK_RE)) {
      if (!m[1]) continue;
      const parsed = parseBoardLink(m[1], origin);
      if (parsed && parsed.sceneId !== sceneId) {
        links.push({
          fromElementId: null,
          toSceneId: parsed.sceneId,
          toElementId: parsed.elementId ?? null,
          kind: parsed.elementId ? "element" : "board",
        });
      }
    }
    for (const t of extractTransclusions(scene.docMd)) {
      if (t.targetId === sceneId) continue;
      links.push({
        fromElementId: null,
        toSceneId: t.targetId,
        toElementId: t.fragmentKind === "element" ? t.fragment : null,
        kind: t.fragmentKind === "element" ? "element" : "board",
      });
    }
  }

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

export type SearchHitKind = "title" | "text" | "markdown" | "note" | "comment" | "doc";

export type SearchHit = {
  board_id: string;
  board_title: string;
  element_id: string | null;
  kind: SearchHitKind;
  snippet: string;
  url: string;
};

/** Merge doc and comment hits by score (stable: equal scores keep their query order). */
export function rankHits(scored: { hit: SearchHit; score: number }[]): SearchHit[] {
  return scored
    .map((s, i) => ({ ...s, i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((s) => s.hit);
}

export type SearchOptions = {
  kinds?: SearchHitKind[];
  spaceId?: string;
};

export const SEARCH_PAGE = 200;
export const SEARCH_MAX_SCANNED = 5_000;

/**
 * Walks keyset-paged DB rows and keeps only those the caller can access until `limit` hits are
 * collected, `maxScanned` rows are checked, or the source is exhausted. Prevents >200 inaccessible
 * rows from hiding valid results (ADR 0040 known limit).
 */
export async function paginateAccessible<Row, Cursor>(opts: {
  pageSize?: number;
  maxScanned?: number;
  limit: number;
  fetchPage: (cursor: Cursor | null, pageSize: number) => Promise<Row[]>;
  cursorOf: (row: Row) => Cursor;
  filterAccessible: (rows: Row[]) => Promise<Row[]>;
}): Promise<{ items: Row[]; truncated: boolean }> {
  const pageSize = opts.pageSize ?? SEARCH_PAGE;
  const maxScanned = opts.maxScanned ?? SEARCH_MAX_SCANNED;
  const items: Row[] = [];
  let cursor: Cursor | null = null;
  let scanned = 0;
  let exhausted = false;

  while (items.length < opts.limit && scanned < maxScanned) {
    const page = await opts.fetchPage(cursor, pageSize);
    if (!page.length) {
      exhausted = true;
      break;
    }
    scanned += page.length;
    const last = page.at(-1);
    if (last !== undefined) cursor = opts.cursorOf(last);
    const ok = await opts.filterAccessible(page);
    for (const row of ok.slice(0, opts.limit - items.length)) items.push(row);
    if (page.length < pageSize) {
      exhausted = true;
      break;
    }
  }
  return { items, truncated: !exhausted && items.length < opts.limit };
}

/** Search across board titles, text, Markdown, notes, and comments with full access pagination. */
export async function searchContentPageForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
  query: string,
  limit = 30,
  allow?: SceneFilter,
  opts?: SearchOptions,
): Promise<{ results: SearchHit[]; truncated: boolean }> {
  const q = query.trim();
  if (!q) return { results: [], truncated: false };
  const qNorm = normalizeSearchText(q);
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const likeNorm = `%${qNorm.replace(/[\\%_]/g, "\\$&")}%`;
  const kinds = opts?.kinds?.length ? opts.kinds : null;
  const docKinds = kinds
    ? kinds.filter((k): k is SearchDoc["sourceKind"] => k !== "comment")
    : null;
  const wantDocs = !docKinds || docKinds.length > 0;
  const wantComments = !kinds || kinds.includes("comment");
  const maxLinkRole = getEnv().MAX_LINK_ROLE;

  const filterRows = async <T extends { sceneId: string }>(rows: T[]) => {
    const access = await batchSceneAccess(
      db,
      user,
      rows.map((r) => r.sceneId),
      maxLinkRole,
    );
    const scoped = allow ? await allow([...access.keys()]) : null;
    return rows.filter((r) => access.has(r.sceneId) && (!scoped || scoped.has(r.sceneId)));
  };

  let truncated = false;
  const scored: { hit: SearchHit; score: number }[] = [];
  const content = schema.sceneSearchIndex.content;
  // Relevance (ADR 0053): exact/title boosts + ts_rank + pg_trgm word_similarity, rounded so the
  // keyset cursor (score, scene_id, item_key) round-trips exactly through JS.
  const docScore = sql<string>`round((
      (CASE WHEN lower(${content}) = lower(${q}) THEN 3 ELSE 0 END)
    + (CASE ${schema.sceneSearchIndex.sourceKind} WHEN 'title' THEN 1.5 WHEN 'doc' THEN 0.25 ELSE 0 END)
    + ts_rank(to_tsvector('simple', ${content}), plainto_tsquery('simple', ${q}))
    + word_similarity(${qNorm}, sab_search_norm(${content}))
  )::numeric, 6)`;

  if (wantDocs) {
    type DocCursor = { score: string; sceneId: string; itemKey: string };
    const docPage = await paginateAccessible({
      limit,
      fetchPage: (cursor: DocCursor | null, pageSize) =>
        db
          .select({
            sceneId: schema.sceneSearchIndex.sceneId,
            itemKey: schema.sceneSearchIndex.itemKey,
            sceneTitle: schema.scenes.title,
            sceneKind: schema.scenes.kind,
            elementId: schema.sceneSearchIndex.elementId,
            sourceKind: schema.sceneSearchIndex.sourceKind,
            content: schema.sceneSearchIndex.content,
            score: docScore,
          })
          .from(schema.sceneSearchIndex)
          .innerJoin(schema.scenes, eq(schema.scenes.id, schema.sceneSearchIndex.sceneId))
          .where(
            and(
              isNull(schema.scenes.deletedAt),
              opts?.spaceId ? eq(schema.scenes.spaceId, opts.spaceId) : undefined,
              docKinds ? inArray(schema.sceneSearchIndex.sourceKind, docKinds) : undefined,
              sql`(to_tsvector('simple', ${schema.sceneSearchIndex.content}) @@ plainto_tsquery('simple', ${q}) OR ${schema.sceneSearchIndex.content} ILIKE ${like} OR sab_search_norm(${schema.sceneSearchIndex.content}) ILIKE ${likeNorm})`,
              cursor
                ? sql`(${docScore} < ${cursor.score}::numeric OR (${docScore} = ${cursor.score}::numeric AND (${schema.sceneSearchIndex.sceneId}, ${schema.sceneSearchIndex.itemKey}) > (${cursor.sceneId}, ${cursor.itemKey})))`
                : undefined,
            ),
          )
          .orderBy(
            desc(docScore),
            asc(schema.sceneSearchIndex.sceneId),
            asc(schema.sceneSearchIndex.itemKey),
          )
          .limit(pageSize),
      cursorOf: (r) => ({ score: String(r.score), sceneId: r.sceneId, itemKey: r.itemKey }),
      filterAccessible: filterRows,
    });
    truncated = truncated || docPage.truncated;
    for (const r of docPage.items) {
      const base = r.sceneKind === "doc" ? `/d/${r.sceneId}` : `/s/${r.sceneId}`;
      scored.push({
        score: Number(r.score),
        hit: {
          board_id: r.sceneId,
          board_title: r.sceneTitle,
          element_id: r.elementId,
          kind: r.sourceKind,
          snippet: r.content.slice(0, 240),
          url: r.elementId && r.sceneKind !== "doc" ? `${base}?el=${r.elementId}` : base,
        },
      });
    }
  }

  // Comments are fetched with the full limit too, so a strong comment match can outrank weak
  // doc matches; both lists are merged by score and cut to `limit` below.
  if (wantComments) {
    const cbody = schema.comments.body;
    const commentScore = sql<string>`round((
        (CASE WHEN lower(${cbody}) = lower(${q}) THEN 3 ELSE 0 END)
      + ts_rank(to_tsvector('simple', ${cbody}), plainto_tsquery('simple', ${q}))
      + word_similarity(${qNorm}, sab_search_norm(${cbody}))
    )::numeric, 6)`;
    type CommentCursor = { score: string; id: string };
    const commentPage = await paginateAccessible({
      limit,
      fetchPage: (cursor: CommentCursor | null, pageSize) =>
        db
          .select({
            id: schema.comments.id,
            sceneId: schema.commentThreads.sceneId,
            sceneTitle: schema.scenes.title,
            elementId: schema.commentThreads.elementId,
            threadId: schema.commentThreads.id,
            body: schema.comments.body,
            score: commentScore,
          })
          .from(schema.comments)
          .innerJoin(schema.commentThreads, eq(schema.commentThreads.id, schema.comments.threadId))
          .innerJoin(schema.scenes, eq(schema.scenes.id, schema.commentThreads.sceneId))
          .where(
            and(
              isNull(schema.scenes.deletedAt),
              opts?.spaceId ? eq(schema.scenes.spaceId, opts.spaceId) : undefined,
              sql`(to_tsvector('simple', ${schema.comments.body}) @@ plainto_tsquery('simple', ${q}) OR ${schema.comments.body} ILIKE ${like} OR sab_search_norm(${schema.comments.body}) ILIKE ${likeNorm})`,
              cursor
                ? sql`(${commentScore} < ${cursor.score}::numeric OR (${commentScore} = ${cursor.score}::numeric AND ${schema.comments.id} > ${cursor.id}))`
                : undefined,
            ),
          )
          .orderBy(desc(commentScore), asc(schema.comments.id))
          .limit(pageSize),
      cursorOf: (r) => ({ score: String(r.score), id: r.id }),
      filterAccessible: filterRows,
    });
    truncated = truncated || commentPage.truncated;
    for (const r of commentPage.items) {
      const qs = new URLSearchParams();
      if (r.elementId) qs.set("el", r.elementId);
      qs.set("thread", r.threadId);
      scored.push({
        score: Number(r.score),
        hit: {
          board_id: r.sceneId,
          board_title: r.sceneTitle,
          element_id: r.elementId,
          kind: "comment",
          snippet: r.body.slice(0, 240),
          url: `/s/${r.sceneId}?${qs.toString()}`,
        },
      });
    }
  }

  const results = rankHits(scored).slice(0, limit);
  return { results, truncated: truncated || scored.length > limit };
}

/** Search across board titles, text elements, Markdown blocks, notes, and comments (Arabic + English). */
export async function searchContentForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
  query: string,
  limit = 30,
  allow?: SceneFilter,
  opts?: SearchOptions,
): Promise<SearchHit[]> {
  const { results } = await searchContentPageForUser(db, user, query, limit, allow, opts);
  return results;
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

/** Outgoing links from `sceneId` to other boards (only targets the user can view). */
export async function getOutgoingLinksForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
  sceneId: string,
  allow?: SceneFilter,
) {
  const rows = await db
    .select({
      toSceneId: schema.sceneLinks.toSceneId,
      toTitle: schema.scenes.title,
      fromElementId: schema.sceneLinks.fromElementId,
      toElementId: schema.sceneLinks.toElementId,
      kind: schema.sceneLinks.kind,
    })
    .from(schema.sceneLinks)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.sceneLinks.toSceneId))
    .where(and(eq(schema.sceneLinks.fromSceneId, sceneId), isNull(schema.scenes.deletedAt)));
  const access = await batchSceneAccess(
    db,
    user,
    rows.map((r) => r.toSceneId),
    getEnv().MAX_LINK_ROLE,
  );
  const scoped = allow ? await allow([...access.keys()]) : null;
  return rows
    .filter((r) => access.has(r.toSceneId) && (!scoped || scoped.has(r.toSceneId)))
    .map((r) => ({
      to_board_id: r.toSceneId,
      to_board_title: r.toTitle,
      from_element_id: r.fromElementId,
      to_element_id: r.toElementId,
      kind: r.kind,
      url: r.toElementId ? `/s/${r.toSceneId}?el=${r.toElementId}` : `/s/${r.toSceneId}`,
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
