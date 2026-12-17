// "Shared with me" (spec 04 §6.3): boards and folders shared with you or a group you are in.
import { schema } from "@sabbora/db";
import { groupsOf } from "@sabbora/db/access";
import { and, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { Folder, LayoutDashboard, Users } from "lucide-react";
import Link from "next/link";
import { getDb } from "../../lib/db.ts";
import { requireUser } from "../../lib/session.ts";
import { AppHeader } from "../app-header.tsx";
import { Badge, cx, EmptyState, Page, PageHeader } from "../ui.tsx";

type Props = { searchParams: Promise<{ group?: string }> };

const ROLE = {
  viewer: "Can view",
  commenter: "Can comment",
  editor: "Can edit",
  owner: "Full access",
};

export default async function SharedWithMe({ searchParams }: Props) {
  const { group } = await searchParams;
  const { user } = await requireUser("/shared");
  const db = getDb();
  const groupIds = await groupsOf(db, user.id);
  const mine = (t: { principalType: AnyPgColumn; principalId: AnyPgColumn }) =>
    group
      ? and(eq(t.principalType, "group"), eq(t.principalId, group))
      : or(
          and(eq(t.principalType, "user"), eq(t.principalId, user.id)),
          groupIds.length
            ? and(eq(t.principalType, "group"), inArray(t.principalId, groupIds))
            : undefined,
        );
  if (group && !groupIds.includes(group)) return null;

  const [boards, folders, groupRows] = await Promise.all([
    db
      .select({
        id: schema.scenes.id,
        title: schema.scenes.title,
        role: schema.sceneShares.role,
        principalType: schema.sceneShares.principalType,
        principalId: schema.sceneShares.principalId,
        grantedBy: schema.users.name,
        at: schema.sceneShares.createdAt,
        thumbnailKey: schema.scenes.thumbnailKey,
        version: schema.scenes.version,
      })
      .from(schema.sceneShares)
      .innerJoin(schema.scenes, eq(schema.scenes.id, schema.sceneShares.sceneId))
      .leftJoin(schema.users, eq(schema.users.id, schema.sceneShares.grantedBy))
      .where(
        and(
          mine(schema.sceneShares),
          isNull(schema.scenes.deletedAt),
          or(isNull(schema.sceneShares.expiresAt), gt(schema.sceneShares.expiresAt, new Date())),
        ),
      )
      .orderBy(desc(schema.sceneShares.createdAt))
      .limit(500),
    db
      .select({
        id: schema.collections.id,
        spaceId: schema.collections.spaceId,
        name: schema.collections.name,
        role: schema.collectionShares.role,
        principalType: schema.collectionShares.principalType,
        principalId: schema.collectionShares.principalId,
        grantedBy: schema.users.name,
      })
      .from(schema.collectionShares)
      .innerJoin(
        schema.collections,
        eq(schema.collections.id, schema.collectionShares.collectionId),
      )
      .leftJoin(schema.users, eq(schema.users.id, schema.collectionShares.grantedBy))
      .where(and(mine(schema.collectionShares), isNull(schema.collections.deletedAt)))
      .orderBy(desc(schema.collectionShares.createdAt))
      .limit(500),
    groupIds.length
      ? db
          .select({ id: schema.groups.id, name: schema.groups.name })
          .from(schema.groups)
          .where(inArray(schema.groups.id, groupIds))
      : Promise.resolve([]),
  ]);
  const groupName = new Map(groupRows.map((g) => [g.id, g.name]));
  // one card per board/folder (a share to you and one to your group: show the higher)
  const unique = <T extends { id: string }>(rows: T[]) => [
    ...new Map(rows.map((r) => [r.id, r])).values(),
  ];
  const via = (r: { principalType: string; principalId: string; grantedBy: string | null }) =>
    [
      r.grantedBy ? `from ${r.grantedBy}` : null,
      r.principalType === "group" ? `via ${groupName.get(r.principalId) ?? "a group"}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          title="Shared with me"
          description="Boards and folders people shared with you or with a group you are in."
        />
        {groupRows.length > 0 && (
          <nav className="-mt-2 flex flex-wrap gap-1.5 text-sm" aria-label="Filter by group">
            {[{ id: "", name: "All" }, ...groupRows].map((g) => {
              const on = (group ?? "") === g.id;
              return (
                <Link
                  key={g.id || "all"}
                  href={g.id ? `/shared?group=${g.id}` : "/shared"}
                  aria-current={on ? "page" : undefined}
                  className={cx(
                    "rounded-full border px-3 py-1 font-medium transition-colors",
                    on
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-stone-200 bg-surface text-stone-600 hover:border-stone-300 hover:text-stone-900",
                  )}
                >
                  {g.name}
                </Link>
              );
            })}
          </nav>
        )}
        {folders.length > 0 && (
          <section
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            aria-label="Shared folders"
          >
            {unique(folders).map((f) => (
              <Link
                key={f.id}
                href={`/spaces/${f.spaceId}?folder=${f.id}`}
                className="flex items-center gap-3 rounded-xl border border-stone-200 bg-surface p-3 shadow-xs transition hover:border-stone-300 hover:shadow-sm"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                  <Folder className="h-[18px] w-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-stone-900">
                    {f.name}
                  </span>
                  <span className="block truncate text-xs text-stone-500">
                    {via(f) || "Shared folder"}
                  </span>
                </span>
                <Badge>{ROLE[f.role]}</Badge>
              </Link>
            ))}
          </section>
        )}
        {boards.length > 0 && (
          <section
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            aria-label="Shared boards"
          >
            {unique(boards).map((b) => (
              <Link
                key={b.id}
                href={`/s/${b.id}`}
                data-testid="shared-board"
                className="group flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-xs transition hover:border-stone-300 hover:shadow-md"
              >
                <div className="flex aspect-[16/10] items-center justify-center border-b border-stone-100 bg-surface p-3">
                  {b.thumbnailKey ? (
                    // biome-ignore lint/performance/noImgElement: private, permission-checked image
                    <img
                      src={`/api/scenes/${b.id}/thumbnail?v=${b.version}`}
                      alt=""
                      className="board-thumb h-full w-full object-contain transition group-hover:scale-[1.02]"
                      loading="lazy"
                    />
                  ) : (
                    <LayoutDashboard
                      className="h-8 w-8 text-stone-300"
                      strokeWidth={1.5}
                      aria-hidden
                    />
                  )}
                </div>
                <div className="flex items-start gap-2 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-stone-900">{b.title}</div>
                    <div className="truncate text-xs text-stone-500">
                      {via(b) || "Shared with you"}
                    </div>
                  </div>
                  <Badge>{ROLE[b.role]}</Badge>
                </div>
              </Link>
            ))}
          </section>
        )}
        {boards.length === 0 && folders.length === 0 && (
          <EmptyState icon={<Users aria-hidden />} title="Nothing shared with you yet">
            When someone shares a board or a folder with you or one of your groups, it shows up
            here.
          </EmptyState>
        )}
      </Page>
    </>
  );
}
