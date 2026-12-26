// What [[ and @ complete to in the Markdown editor (P2.6, ADR 0032): boards the person can open,
// and people they could mention. Every board candidate is checked with the full access rules.
import { type DbLike, schema } from "@sabbora/db";
import type { Person } from "@sabbora/db/access";
import { batchSceneAccess } from "@sabbora/db/access";
import { and, desc, eq, ilike, isNull, ne, or, sql } from "drizzle-orm";
import { getEnv } from "./env.ts";

export type LinkTarget = { kind: "board" | "person"; id: string; label: string; detail: string };

const CANDIDATES = 40;
const SHOWN = 8;
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

export async function searchBoards(
  db: DbLike,
  person: Person,
  q: string,
  shown = SHOWN,
): Promise<LinkTarget[]> {
  const rows = await db
    .select({
      id: schema.scenes.id,
      title: schema.scenes.title,
      space: schema.spaces.name,
      spaceId: schema.scenes.spaceId,
      collectionId: schema.scenes.collectionId,
    })
    .from(schema.scenes)
    .innerJoin(schema.spaces, eq(schema.spaces.id, schema.scenes.spaceId))
    .where(
      and(
        isNull(schema.scenes.deletedAt),
        q
          ? or(
              ilike(schema.scenes.title, likeOf(q)),
              sql`coalesce(${schema.scenes.properties}->>'aliases', '') ILIKE ${likeOf(q)}`,
            )
          : undefined,
      ),
    )
    .orderBy(desc(schema.scenes.updatedAt))
    .limit(Math.max(CANDIDATES, shown * 3));
  const allowed = await batchSceneAccess(
    db,
    person,
    rows.map((r) => r.id),
    getEnv().MAX_LINK_ROLE,
  );
  return rows
    .filter((r) => allowed.has(r.id))
    .slice(0, shown)
    .map((r) => ({ kind: "board", id: r.id, label: r.title, detail: r.space }));
}

export async function searchPeople(db: DbLike, person: Person, q: string): Promise<LinkTarget[]> {
  const allowGuests = getEnv().ALLOW_SHARE_WITH_GUESTS;
  const like = likeOf(q);
  const rows = await db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.status, "active"),
        allowGuests ? undefined : ne(schema.users.instanceRole, "guest"),
        q ? or(ilike(schema.users.name, like), ilike(schema.users.email, like)) : undefined,
      ),
    )
    .orderBy(sql`case when ${schema.users.id} = ${person.id} then 0 else 1 end`, schema.users.name)
    .limit(SHOWN);
  return rows.map((u) => ({
    kind: "person",
    id: u.id,
    label: u.name,
    detail: u.id === person.id ? `${u.email} (you)` : u.email,
  }));
}
