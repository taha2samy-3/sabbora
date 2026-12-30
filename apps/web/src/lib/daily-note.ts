// Shared helper to find or create a user's Daily Note (Daily/YYYY-MM-DD) safely.
import { type Db, type DbLike, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ensurePersonalSpace } from "./provision.ts";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeDailyDate(raw?: string | null): string {
  if (raw && DATE_RE.test(raw)) return raw;
  return new Date().toISOString().slice(0, 10);
}

export async function ensureDailyNote(
  db: Db,
  user: { id: string },
  dateInput?: string | null,
): Promise<{ id: string; title: string; created: boolean }> {
  const spaceId = await ensurePersonalSpace(db, user.id);
  // one at a time per person: two quick clicks never make two "Daily" folders or notes (E4)
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`daily:${user.id}`}))`);
    return findOrCreate(tx, user, spaceId, normalizeDailyDate(dateInput));
  });
}

async function findOrCreate(
  db: DbLike,
  user: { id: string },
  spaceId: string,
  today: string,
): Promise<{ id: string; title: string; created: boolean }> {
  let [folder] = await db
    .select({ id: schema.collections.id })
    .from(schema.collections)
    .where(
      and(
        eq(schema.collections.spaceId, spaceId),
        eq(schema.collections.name, "Daily"),
        isNull(schema.collections.parentId),
        isNull(schema.collections.deletedAt),
      ),
    )
    .limit(1);

  if (!folder) {
    const fid = newId("collection");
    await db.insert(schema.collections).values({
      id: fid,
      spaceId,
      parentId: null,
      name: "Daily",
      createdBy: user.id,
    });
    folder = { id: fid };
  }

  const [existing] = await db
    .select({ id: schema.scenes.id, title: schema.scenes.title })
    .from(schema.scenes)
    .where(
      and(
        eq(schema.scenes.spaceId, spaceId),
        eq(schema.scenes.collectionId, folder.id),
        eq(schema.scenes.kind, "doc"),
        eq(schema.scenes.title, today),
        isNull(schema.scenes.deletedAt),
      ),
    )
    .limit(1);

  if (existing) {
    return { id: existing.id, title: existing.title, created: false };
  }

  const id = newId("scene");
  // Clean headings without blank `- [ ] ` checkboxes so /tasks isn't polluted with empty tasks.
  const body = `# ${today}

## Goals

## Notes

## Linked Boards

## Action Items
`;
  await db.insert(schema.scenes).values({
    id,
    spaceId,
    collectionId: folder.id,
    kind: "doc",
    title: today,
    docMd: body,
    properties: { status: "draft", tags: ["daily"] },
    createdBy: user.id,
    updatedBy: user.id,
  });

  return { id, title: today, created: true };
}
