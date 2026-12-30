import { schema } from "@sabbora/db";
import { canEdit, canGrant } from "@sabbora/shared";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import {
  ChevronRight,
  FileText,
  Folder,
  LayoutDashboard,
  Pencil,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { BUILTIN_TEMPLATES } from "../../../lib/mcp/templates.ts";
import { requireUser } from "../../../lib/session.ts";
import { listTrashOp } from "../../../lib/workspace-ops.ts";
import { AppHeader } from "../../app-header.tsx";
import { ConfirmButton } from "../../confirm-button.tsx";
import { ShareButton } from "../../share/share-dialog.tsx";
import {
  Alert,
  button,
  cx,
  EmptyState,
  inputClass,
  menuDanger,
  menuItem,
  menuPanel,
  menuTrigger,
  Page,
  PageHeader,
} from "../../ui.tsx";
import { deleteBoard, deleteFolder, renameBoard, renameFolder } from "../actions.ts";
import { Draggable, DropTarget } from "../drag-drop.tsx";
import { BasesViewBody, BasesViewSwitcher, type ViewMode } from "./bases-views.tsx";
import { BookmarksStrip } from "./bookmarks-strip.tsx";
import { CardMetaEditor } from "./card-meta-editor.tsx";
import { FolderSettingsButton } from "./folder-settings.tsx";
import { DailyNoteButton, NewItemMenu, TemplatesButton } from "./new-item-menu.tsx";
import { SaveTemplateButton } from "./save-template-button.tsx";
import { SharedWithBadge, type ShareEntry } from "./shared-badge.tsx";
import { TrashView } from "./trash-view.tsx";

type Props = {
  params: Promise<{ spaceId: string }>;
  searchParams: Promise<{
    folder?: string;
    q?: string;
    error?: string;
    view?: string;
    tag?: string;
  }>;
};

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
function ago(d: Date): string {
  const s = Math.round((d.getTime() - Date.now()) / 1000);
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, secs] of steps)
    if (Math.abs(s) >= secs) return rtf.format(Math.round(s / secs), unit);
  return "just now";
}

const dots = (
  <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
    <circle cx="4.5" cy="10" r="1.6" />
    <circle cx="10" cy="10" r="1.6" />
    <circle cx="15.5" cy="10" r="1.6" />
  </svg>
);

export default async function SpacePage({ params, searchParams }: Props) {
  const { spaceId } = await params;
  const { folder: folderId, q, error, view, tag: tagFilter } = await searchParams;
  const isTrash = view === "trash";
  const { user } = await requireUser(`/spaces/${spaceId}`);
  const db = getDb();
  const folder = folderId ? await collectionInSpace(db, folderId, spaceId) : null;
  if (folderId && !folder) notFound();
  // the whole space for its members; a folder also for people it (or a folder above) is shared with
  const role = await folderRoleFor(db, user, spaceId, folder?.id ?? null);
  if (!role) notFound();
  const [space] = await db.select().from(schema.spaces).where(eq(schema.spaces.id, spaceId));
  if (!space) notFound();
  const editable = canEdit(role);
  const sharer = canGrant(role, "viewer");
  const trash = isTrash
    ? await listTrashOp(db, { user, scope: "read" }, spaceId)
    : { boards: [], folders: [] };
  const validViews = new Set<ViewMode>(["grid", "book", "table", "cards", "kanban"]);
  const activeView: ViewMode = isTrash
    ? "grid"
    : view && validViews.has(view as ViewMode)
      ? (view as ViewMode)
      : (folder?.viewMode ?? "grid");

  // Load space metadata + all active collections in one roundtrip for instant breadcrumb traversal.
  const search = q?.trim();
  const [allCollections, boards, customTemplates] = await Promise.all([
    db
      .select()
      .from(schema.collections)
      .where(and(eq(schema.collections.spaceId, spaceId), isNull(schema.collections.deletedAt)))
      .orderBy(asc(schema.collections.name)),
    db
      .select({
        id: schema.scenes.id,
        kind: schema.scenes.kind,
        title: schema.scenes.title,
        docExcerpt: sql<string>`left(coalesce(${schema.scenes.docMd}, ''), 260)`,
        sortOrder: schema.scenes.sortOrder,
        properties: schema.scenes.properties,
        generalAccess: schema.scenes.generalAccess,
        updatedAt: schema.scenes.updatedAt,
        thumbnailKey: schema.scenes.thumbnailKey,
        version: schema.scenes.version,
      })
      .from(schema.scenes)
      .where(
        and(
          eq(schema.scenes.spaceId, spaceId),
          isNull(schema.scenes.deletedAt),
          search
            ? ilike(schema.scenes.title, `%${search.replace(/[\\%_]/g, "\\$&")}%`)
            : folder
              ? eq(schema.scenes.collectionId, folder.id)
              : isNull(schema.scenes.collectionId),
        ),
      )
      .orderBy(asc(schema.scenes.sortOrder), desc(schema.scenes.updatedAt))
      .limit(500),
    editable
      ? db
          .select({
            id: schema.templates.id,
            name: schema.templates.name,
            description: schema.templates.description,
          })
          .from(schema.templates)
          .where(
            and(
              eq(schema.templates.kind, "template"),
              or(eq(schema.templates.spaceId, spaceId), isNull(schema.templates.spaceId)),
            ),
          )
          .orderBy(desc(schema.templates.createdAt))
          .limit(30)
      : Promise.resolve([]),
  ]);
  const boardTemplates = [
    ...customTemplates.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description || "Saved custom board template",
      custom: true,
    })),
    ...BUILTIN_TEMPLATES.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      custom: false,
    })),
  ];

  const colMap = new Map(allCollections.map((c) => [c.id, c]));
  const crumbs: { id: string; name: string }[] = [];
  for (let c = folder, depth = 0; c && depth < 20; depth++) {
    crumbs.unshift({ id: c.id, name: c.name });
    c = c.parentId ? (colMap.get(c.parentId) ?? null) : null;
  }
  const folders = search
    ? []
    : allCollections.filter((c) => (folder ? c.parentId === folder.id : c.parentId === null));

  // Batch-load direct shares + active share links (zero N+1) for hover tooltips on cards.
  const sceneIds = boards.map((b) => b.id);
  const folderIds = folders.map((f) => f.id);
  const [sShares, cShares, activeLinks] = await Promise.all([
    sceneIds.length
      ? db
          .select({
            sceneId: schema.sceneShares.sceneId,
            principalType: schema.sceneShares.principalType,
            principalId: schema.sceneShares.principalId,
            role: schema.sceneShares.role,
          })
          .from(schema.sceneShares)
          .where(inArray(schema.sceneShares.sceneId, sceneIds))
      : Promise.resolve([]),
    folderIds.length
      ? db
          .select({
            collectionId: schema.collectionShares.collectionId,
            principalType: schema.collectionShares.principalType,
            principalId: schema.collectionShares.principalId,
            role: schema.collectionShares.role,
          })
          .from(schema.collectionShares)
          .where(inArray(schema.collectionShares.collectionId, folderIds))
      : Promise.resolve([]),
    sceneIds.length
      ? db
          .select({
            id: schema.shareLinks.id,
            sceneId: schema.shareLinks.sceneId,
            role: schema.shareLinks.role,
          })
          .from(schema.shareLinks)
          .where(
            and(
              inArray(schema.shareLinks.sceneId, sceneIds),
              isNull(schema.shareLinks.revokedAt),
              sql`${schema.shareLinks.expiresAt} > now()`,
            ),
          )
      : Promise.resolve([]),
  ]);

  const userPrincipalIds = [
    ...new Set(
      [...sShares, ...cShares].filter((s) => s.principalType === "user").map((s) => s.principalId),
    ),
  ];
  const groupPrincipalIds = [
    ...new Set(
      [...sShares, ...cShares].filter((s) => s.principalType === "group").map((s) => s.principalId),
    ),
  ];
  const [sharedUsers, sharedGroups] = await Promise.all([
    userPrincipalIds.length
      ? db
          .select({ id: schema.users.id, name: schema.users.name })
          .from(schema.users)
          .where(inArray(schema.users.id, userPrincipalIds))
      : Promise.resolve([]),
    groupPrincipalIds.length
      ? db
          .select({ id: schema.groups.id, name: schema.groups.name })
          .from(schema.groups)
          .where(inArray(schema.groups.id, groupPrincipalIds))
      : Promise.resolve([]),
  ]);
  const userNameById = new Map(sharedUsers.map((u) => [u.id, u.name]));
  const groupNameById = new Map(sharedGroups.map((g) => [g.id, g.name]));

  const sceneShareMap = new Map<string, ShareEntry[]>();
  for (const b of boards) {
    if (b.generalAccess !== "restricted") {
      sceneShareMap.set(b.id, [
        { id: "company", kind: "company", label: "Everyone signed in", role: b.generalAccess },
      ]);
    }
  }
  for (const s of sShares) {
    const arr = sceneShareMap.get(s.sceneId) ?? [];
    arr.push({
      id: `${s.principalType}:${s.principalId}`,
      kind: s.principalType === "group" ? "group" : "user",
      label:
        s.principalType === "group"
          ? (groupNameById.get(s.principalId) ?? "Group")
          : (userNameById.get(s.principalId) ?? "Member"),
      role: s.role,
    });
    sceneShareMap.set(s.sceneId, arr);
  }
  for (const lnk of activeLinks) {
    const arr = sceneShareMap.get(lnk.sceneId) ?? [];
    arr.push({ id: `link:${lnk.id}`, kind: "link", label: "Active share link", role: lnk.role });
    sceneShareMap.set(lnk.sceneId, arr);
  }

  const folderShareMap = new Map<string, ShareEntry[]>();
  for (const s of cShares) {
    const arr = folderShareMap.get(s.collectionId) ?? [];
    arr.push({
      id: `${s.principalType}:${s.principalId}`,
      kind: s.principalType === "group" ? "group" : "user",
      label:
        s.principalType === "group"
          ? (groupNameById.get(s.principalId) ?? "Group")
          : (userNameById.get(s.principalId) ?? "Member"),
      role: s.role,
    });
    folderShareMap.set(s.collectionId, arr);
  }

  const allTags = [
    ...new Set(
      boards.flatMap((b) =>
        Array.isArray(b.properties?.tags) ? b.properties.tags.map((t) => String(t).trim()) : [],
      ),
    ),
  ]
    .filter(Boolean)
    .sort()
    .slice(0, 12);

  const visibleBoards = tagFilter
    ? boards.filter(
        (b) =>
          Array.isArray(b.properties?.tags) && b.properties.tags.map(String).includes(tagFilter),
      )
    : boards;

  const spaceLabel = space.type === "personal" ? "Personal space" : space.name;

  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          before={
            crumbs.length > 0 && (
              <nav
                className="flex flex-wrap items-center gap-0.5 text-sm text-stone-500"
                aria-label="Breadcrumb"
              >
                <DropTarget folderId={null} label={`Move to ${spaceLabel}`} className="rounded-md">
                  <Link
                    href={`/spaces/${spaceId}`}
                    className="rounded-md px-1.5 py-0.5 hover:bg-stone-100 hover:text-stone-900"
                  >
                    {spaceLabel}
                  </Link>
                </DropTarget>
                {crumbs.slice(0, -1).map((c) => (
                  <span key={c.id} className="flex items-center gap-0.5">
                    <ChevronRight className="h-3.5 w-3.5 text-stone-400" aria-hidden />
                    <DropTarget
                      folderId={c.id}
                      label={`Move into ${c.name}`}
                      className="rounded-md"
                    >
                      <Link
                        href={`/spaces/${spaceId}?folder=${c.id}`}
                        className="rounded-md px-1.5 py-0.5 hover:bg-stone-100 hover:text-stone-900"
                      >
                        {c.name}
                      </Link>
                    </DropTarget>
                  </span>
                ))}
                <ChevronRight className="h-3.5 w-3.5 text-stone-400" aria-hidden />
              </nav>
            )
          }
          title={
            crumbs.length ? (
              <span className="inline-flex items-center gap-2">
                <Folder className="h-6 w-6 text-stone-400" aria-hidden />
                {crumbs.at(-1)?.name}
              </span>
            ) : space.type === "personal" ? (
              "My boards"
            ) : (
              spaceLabel
            )
          }
          description={
            crumbs.length === 0 && space.type === "personal"
              ? "Your personal space. Only you see it until you share something."
              : undefined
          }
          actions={
            isTrash ? (
              <Link href={`/spaces/${spaceId}`} className={button("secondary")}>
                Back to boards
              </Link>
            ) : (
              <>
                <form className="relative" action={`/spaces/${spaceId}`}>
                  <Search
                    className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
                    aria-hidden
                  />
                  <input
                    name="q"
                    defaultValue={search}
                    placeholder="Search…"
                    aria-label="Search boards"
                    className={cx(inputClass, "w-44 ps-9")}
                  />
                </form>
                {editable && (
                  <>
                    {folder && (
                      <FolderSettingsButton
                        spaceId={spaceId}
                        folderId={folder.id}
                        folderName={folder.name}
                      />
                    )}
                    <DailyNoteButton />
                    <Link
                      href={`/spaces/${spaceId}?view=trash`}
                      data-testid="trash-link"
                      className={button("ghost", "sm", "h-9")}
                      title="View deleted boards and folders"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Trash
                    </Link>
                    <TemplatesButton
                      spaceId={spaceId}
                      folderId={folder?.id ?? null}
                      boardTemplates={boardTemplates}
                    />
                    <NewItemMenu
                      spaceId={spaceId}
                      folderId={folder?.id ?? null}
                      boardTemplates={boardTemplates}
                    />
                  </>
                )}
              </>
            )
          }
        />

        {isTrash ? (
          <TrashView
            boards={trash.boards.map((b) => ({
              id: b.id,
              title: b.title,
              deleted_at: b.deleted_at ?? null,
            }))}
            folders={trash.folders.map((f) => ({
              id: f.id,
              name: f.name,
              deleted_at: f.deleted_at ?? null,
            }))}
            canPurge={role === "owner" || user.instanceRole === "admin"}
          />
        ) : (
          <>
            {error === "folder_forbidden" && (
              <Alert>You need edit access to that folder to delete it.</Alert>
            )}
            {!search && <BookmarksStrip />}
            {search && (
              <p className="text-sm text-stone-500">
                {boards.length} result{boards.length === 1 ? "" : "s"} for “{search}” ·{" "}
                <Link
                  className="font-medium text-brand hover:underline"
                  href={`/spaces/${spaceId}`}
                >
                  Clear search
                </Link>
              </p>
            )}

            {folders.length > 0 && (
              <section className="flex flex-col gap-3" aria-label="Folders">
                <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
                  Folders
                </h2>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {folders.map((f) => (
                    <DropTarget
                      key={f.id}
                      folderId={f.id}
                      label={`Move into ${f.name}`}
                      className="relative rounded-xl"
                    >
                      <Draggable item={{ kind: "collection", id: f.id }}>
                        <div className="group relative flex items-center gap-3 rounded-xl border border-stone-200 bg-surface py-2.5 ps-3 pe-1.5 shadow-xs transition hover:border-stone-300 hover:shadow-sm">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                            <Folder className="h-[18px] w-[18px]" aria-hidden />
                          </span>
                          <Link
                            href={`/spaces/${spaceId}?folder=${f.id}`}
                            className="min-w-0 flex-1 truncate text-sm font-medium text-stone-800 after:absolute after:inset-0"
                          >
                            {f.name}
                          </Link>
                          <SharedWithBadge entries={folderShareMap.get(f.id) ?? []} />
                          {editable && (
                            <details className="relative z-10 open:z-40" data-menu>
                              <summary className={menuTrigger} aria-label="Folder actions">
                                {dots}
                              </summary>
                              <div className={cx(menuPanel, "w-64")}>
                                <form action={renameFolder} className="flex gap-2 p-1.5">
                                  <input type="hidden" name="spaceId" value={spaceId} />
                                  <input type="hidden" name="folderId" value={f.id} />
                                  <input
                                    name="name"
                                    defaultValue={f.name}
                                    required
                                    maxLength={200}
                                    aria-label="Folder name"
                                    className={inputClass}
                                  />
                                  <button type="submit" className={button("secondary")}>
                                    Rename
                                  </button>
                                </form>
                                <div className="my-1 h-px bg-stone-100" />
                                {sharer && (
                                  <ShareButton
                                    target={{ kind: "collection", id: f.id }}
                                    label="Share folder"
                                    icon={<Share2 className="h-4 w-4 text-stone-500" aria-hidden />}
                                    className={menuItem}
                                  />
                                )}
                                <form action={deleteFolder}>
                                  <input type="hidden" name="spaceId" value={spaceId} />
                                  <input type="hidden" name="folderId" value={f.id} />
                                  <ConfirmButton
                                    message={`Delete folder “${f.name}” and everything inside it? Its boards and folders move to Trash and can be restored together.`}
                                    className={menuDanger}
                                  >
                                    <Trash2 className="h-4 w-4" aria-hidden />
                                    Delete folder
                                  </ConfirmButton>
                                </form>
                              </div>
                            </details>
                          )}
                        </div>
                      </Draggable>
                    </DropTarget>
                  ))}
                </div>
              </section>
            )}

            {boards.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <BasesViewSwitcher
                  spaceId={spaceId}
                  folderId={folder?.id ?? null}
                  current={activeView}
                  editable={editable}
                />
                {allTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Link
                      href={`/spaces/${spaceId}${folder ? `?folder=${folder.id}` : ""}${activeView !== "grid" ? `${folder ? "&" : "?"}view=${activeView}` : ""}`}
                      className={cx(
                        "rounded-md border px-2 py-1 font-medium transition-colors",
                        !tagFilter
                          ? "border-brand/40 bg-brand-soft text-brand-strong"
                          : "border-stone-200 bg-surface text-stone-600 hover:bg-stone-50",
                      )}
                    >
                      All
                    </Link>
                    {allTags.map((t) => {
                      const qs = new URLSearchParams();
                      if (folder) qs.set("folder", folder.id);
                      if (activeView !== "grid") qs.set("view", activeView);
                      qs.set("tag", t);
                      const on = tagFilter === t;
                      return (
                        <Link
                          key={t}
                          href={`/spaces/${spaceId}?${qs.toString()}`}
                          className={cx(
                            "rounded-md border px-2 py-1 transition-colors",
                            on
                              ? "border-brand/40 bg-brand-soft font-medium text-brand-strong"
                              : "border-stone-200 bg-surface text-stone-600 hover:bg-stone-50",
                          )}
                        >
                          #{t}
                        </Link>
                      );
                    })}
                    <Link
                      href="/properties"
                      className="rounded-md px-2 py-1 font-medium text-brand hover:underline"
                    >
                      Manage tags →
                    </Link>
                  </div>
                )}
              </div>
            )}

            {visibleBoards.length > 0 && activeView !== "grid" && (
              <BasesViewBody
                mode={activeView}
                folderId={folder?.id ?? null}
                editable={editable}
                items={visibleBoards.map((b) => ({
                  id: b.id,
                  kind: b.kind === "doc" ? "doc" : "board",
                  title: b.title,
                  sortOrder: b.sortOrder,
                  properties: b.properties ?? {},
                  updatedAt: b.updatedAt.toISOString(),
                  thumbnailKey: b.thumbnailKey,
                  version: b.version,
                  sharedWith: sceneShareMap.get(b.id) ?? [],
                }))}
              />
            )}

            {visibleBoards.length > 0 && activeView === "grid" && (
              <section className="flex flex-col gap-3" aria-label="Boards">
                {(folders.length > 0 || search) && (
                  <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
                    Boards &amp; docs
                  </h2>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {visibleBoards.map((b, idx) => {
                    const isDoc = b.kind === "doc";
                    const statusProp =
                      typeof b.properties?.status === "string" && b.properties.status
                        ? b.properties.status
                        : "";
                    const tagsProp = Array.isArray(b.properties?.tags)
                      ? b.properties.tags.map(String)
                      : [];
                    const snippet = isDoc
                      ? b.docExcerpt
                          .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, "")
                          .replace(/^#+\s*/gm, "")
                          .replace(/-{2,}/g, " ")
                          .replace(/[`*_>|[\]]/g, "")
                          .replace(/\s+/g, " ")
                          .trim()
                          .slice(0, 140)
                      : "";
                    const sharedEntries = sceneShareMap.get(b.id) ?? [];
                    return (
                      <Draggable key={b.id} item={{ kind: "scene", id: b.id }}>
                        <div className="group relative flex flex-col rounded-xl border border-stone-200 bg-surface transition-colors hover:border-stone-300 hover:shadow-sm">
                          <Link
                            href={isDoc ? `/d/${b.id}` : `/s/${b.id}`}
                            className="block after:absolute after:inset-0"
                            aria-label={b.title}
                          >
                            <div className="flex aspect-[16/10] flex-col overflow-hidden rounded-t-xl border-b border-stone-100 bg-surface p-3.5">
                              {isDoc ? (
                                <div className="flex h-full flex-col justify-between">
                                  <p
                                    dir="auto"
                                    className="line-clamp-4 text-xs leading-relaxed text-stone-500"
                                  >
                                    {snippet || "Empty document — click to start writing."}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-1 pt-2">
                                    {statusProp && (
                                      <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-medium text-stone-700 capitalize">
                                        {statusProp}
                                      </span>
                                    )}
                                    {tagsProp.slice(0, 2).map((t) => (
                                      <span
                                        key={t}
                                        className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] text-brand-strong"
                                      >
                                        #{t}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : b.thumbnailKey ? (
                                // biome-ignore lint/performance/noImgElement: private, permission-checked image
                                <img
                                  src={`/api/scenes/${b.id}/thumbnail?v=${b.version}`}
                                  alt=""
                                  className="board-thumb h-full w-full object-contain"
                                  loading="lazy"
                                />
                              ) : (
                                <span
                                  className="flex h-full flex-col items-center justify-center gap-1.5 text-stone-300"
                                  aria-hidden
                                >
                                  <LayoutDashboard className="h-7 w-7" strokeWidth={1.5} />
                                  <span className="text-xs text-stone-400">Empty board</span>
                                </span>
                              )}
                            </div>
                          </Link>
                          <div className="flex items-center gap-2 py-2.5 ps-3 pe-1.5">
                            {isDoc ? (
                              <FileText className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                            ) : (
                              <LayoutDashboard
                                className="h-4 w-4 shrink-0 text-brand"
                                aria-hidden
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div
                                dir="auto"
                                className="truncate text-sm font-medium text-stone-900"
                              >
                                {b.title}
                              </div>
                              <div className="flex items-center gap-1.5 text-xs text-stone-500">
                                <span>Edited {ago(b.updatedAt)}</span>
                                {!isDoc && tagsProp.length > 0 && (
                                  <span className="truncate text-[10px] text-brand-strong">
                                    #{tagsProp[0]}
                                  </span>
                                )}
                              </div>
                            </div>
                            <SharedWithBadge entries={sharedEntries} />
                            {editable && (
                              <details className="relative z-10 open:z-40" data-menu>
                                <summary className={menuTrigger} aria-label="Board actions">
                                  {dots}
                                </summary>
                                <div
                                  className={cx(
                                    menuPanel,
                                    idx < 4 ? "top-full mt-1 w-72" : "bottom-10 mt-0 w-72",
                                  )}
                                >
                                  <form action={renameBoard} className="flex gap-2 p-1.5">
                                    <input type="hidden" name="sceneId" value={b.id} />
                                    <input
                                      name="title"
                                      defaultValue={b.title}
                                      required
                                      maxLength={200}
                                      aria-label="Board title"
                                      className={inputClass}
                                    />
                                    <button type="submit" className={button("secondary")}>
                                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                                      Rename
                                    </button>
                                  </form>
                                  <div className="my-1 h-px bg-stone-100" />
                                  <CardMetaEditor
                                    sceneId={b.id}
                                    initialStatus={statusProp}
                                    initialTags={tagsProp}
                                  />
                                  <div className="my-1 h-px bg-stone-100" />
                                  {!isDoc && (
                                    <SaveTemplateButton sceneId={b.id} defaultName={b.title} />
                                  )}
                                  {sharer && (
                                    <ShareButton
                                      target={{ kind: "scene", id: b.id }}
                                      label="Share"
                                      icon={
                                        <Share2 className="h-4 w-4 text-stone-500" aria-hidden />
                                      }
                                      className={menuItem}
                                    />
                                  )}
                                  <form action={deleteBoard}>
                                    <input type="hidden" name="sceneId" value={b.id} />
                                    <ConfirmButton
                                      message={`Delete “${b.title}”?`}
                                      className={menuDanger}
                                    >
                                      <Trash2 className="h-4 w-4" aria-hidden />
                                      Delete
                                    </ConfirmButton>
                                  </form>
                                </div>
                              </details>
                            )}
                          </div>
                        </div>
                      </Draggable>
                    );
                  })}
                </div>
              </section>
            )}

            {boards.length === 0 && folders.length === 0 && !search && (
              <EmptyState
                icon={<LayoutDashboard aria-hidden />}
                title={folder ? "This folder is empty" : "No boards yet"}
              >
                {editable
                  ? "Use “New board” to start drawing, or drag boards here from another folder."
                  : "Boards added here will show up for you."}
              </EmptyState>
            )}
            {search && boards.length === 0 && (
              <EmptyState icon={<Search aria-hidden />} title="No boards match">
                Try another word, or clear the search.
              </EmptyState>
            )}
          </>
        )}
      </Page>
    </>
  );
}
