import { schema } from "@sabbora/db";
import { canEdit, canGrant } from "@sabbora/shared";
import { and, asc, desc, eq, ilike, isNull } from "drizzle-orm";
import {
  ChevronRight,
  FileText,
  Folder,
  LayoutDashboard,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { DOC_TEMPLATES } from "../../../lib/doc-templates.ts";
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
import {
  createBoard,
  createDoc,
  createFolder,
  deleteBoard,
  deleteFolder,
  renameBoard,
  renameFolder,
} from "../actions.ts";
import { Draggable, DropTarget } from "../drag-drop.tsx";
import { BasesViewBody, BasesViewSwitcher, type ViewMode } from "./bases-views.tsx";
import { BookmarksStrip } from "./bookmarks-strip.tsx";
import { FolderSettingsButton } from "./folder-settings.tsx";
import { TrashView } from "./trash-view.tsx";

type Props = {
  params: Promise<{ spaceId: string }>;
  searchParams: Promise<{ folder?: string; q?: string; error?: string; view?: string }>;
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
  const { folder: folderId, q, error, view } = await searchParams;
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

  // breadcrumbs: walk up the parent chain
  const crumbs: { id: string; name: string }[] = [];
  for (let c = folder, depth = 0; c && depth < 20; depth++) {
    crumbs.unshift({ id: c.id, name: c.name });
    c = c.parentId ? await collectionInSpace(db, c.parentId, spaceId) : null;
  }

  const search = q?.trim();
  const [folders, boards] = await Promise.all([
    search
      ? Promise.resolve([])
      : db
          .select()
          .from(schema.collections)
          .where(
            and(
              eq(schema.collections.spaceId, spaceId),
              folder
                ? eq(schema.collections.parentId, folder.id)
                : isNull(schema.collections.parentId),
              isNull(schema.collections.deletedAt),
            ),
          )
          .orderBy(asc(schema.collections.name)),
    db
      .select({
        id: schema.scenes.id,
        kind: schema.scenes.kind,
        title: schema.scenes.title,
        sortOrder: schema.scenes.sortOrder,
        properties: schema.scenes.properties,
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
  ]);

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
                    placeholder="Search boards…"
                    aria-label="Search boards"
                    className={cx(inputClass, "w-56 ps-9")}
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
                    <Link
                      href={`/spaces/${spaceId}?view=trash`}
                      data-testid="trash-link"
                      className={button("ghost")}
                      title="View deleted boards and folders"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Trash
                    </Link>
                    {/* a new folder changes the key: the popup starts closed again */}
                    <details key={`new-folder-${folders.length}`} className="relative">
                      <summary className={button("secondary")}>
                        <Folder className="h-4 w-4" aria-hidden />
                        New folder
                      </summary>
                      <form action={createFolder} className={cx(menuPanel, "w-72 gap-2 p-3")}>
                        <input type="hidden" name="spaceId" value={spaceId} />
                        <input type="hidden" name="parentId" value={folder?.id ?? ""} />
                        <label
                          className="text-xs font-medium text-stone-600"
                          htmlFor="new-folder-name"
                        >
                          Folder name
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="new-folder-name"
                            name="name"
                            required
                            maxLength={200}
                            placeholder="Folder name"
                            className={inputClass}
                          />
                          <button type="submit" className={button("primary")}>
                            Create
                          </button>
                        </div>
                      </form>
                    </details>
                    <form action={createDoc}>
                      <input type="hidden" name="spaceId" value={spaceId} />
                      <input type="hidden" name="folderId" value={folder?.id ?? ""} />
                      <button
                        type="submit"
                        className={button("secondary")}
                        data-testid="new-doc-button"
                      >
                        <FileText className="h-4 w-4" aria-hidden />
                        New doc
                      </button>
                    </form>
                    <details className="relative">
                      <summary
                        data-testid="templates-menu"
                        className={button("ghost", "sm", "h-9 px-2.5")}
                      >
                        Templates
                      </summary>
                      <div className={cx(menuPanel, "w-72 gap-1 p-2")}>
                        {DOC_TEMPLATES.map((tpl) => (
                          <form key={tpl.id} action={createDoc}>
                            <input type="hidden" name="spaceId" value={spaceId} />
                            <input type="hidden" name="folderId" value={folder?.id ?? ""} />
                            <input type="hidden" name="template" value={tpl.id} />
                            <button
                              type="submit"
                              data-testid={`template-${tpl.id}`}
                              className={cx(menuItem, "flex-col items-start gap-0.5 py-2")}
                            >
                              <span className="font-medium text-stone-900">{tpl.name}</span>
                              <span className="text-[11px] font-normal text-stone-500">
                                {tpl.description}
                              </span>
                            </button>
                          </form>
                        ))}
                      </div>
                    </details>
                    <form action={createBoard}>
                      <input type="hidden" name="spaceId" value={spaceId} />
                      <input type="hidden" name="folderId" value={folder?.id ?? ""} />
                      <button type="submit" className={button("primary")}>
                        <Plus className="h-4 w-4" aria-hidden />
                        New board
                      </button>
                    </form>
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
            {error === "folder_not_empty" && (
              <Alert>
                Only empty folders can be deleted. Move or delete its boards and folders first.
              </Alert>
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
                          {editable && (
                            <details className="relative z-10" data-menu>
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
                                    message={`Delete folder “${f.name}”?`}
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
              <div className="flex items-center justify-between gap-3">
                <BasesViewSwitcher
                  spaceId={spaceId}
                  folderId={folder?.id ?? null}
                  current={activeView}
                  editable={editable}
                />
              </div>
            )}

            {boards.length > 0 && activeView !== "grid" && (
              <BasesViewBody
                mode={activeView}
                folderId={folder?.id ?? null}
                editable={editable}
                items={boards.map((b) => ({
                  id: b.id,
                  kind: b.kind === "doc" ? "doc" : "board",
                  title: b.title,
                  sortOrder: b.sortOrder,
                  properties: b.properties ?? {},
                  updatedAt: b.updatedAt.toISOString(),
                  thumbnailKey: b.thumbnailKey,
                  version: b.version,
                }))}
              />
            )}

            {boards.length > 0 && activeView === "grid" && (
              <section className="flex flex-col gap-3" aria-label="Boards">
                {(folders.length > 0 || search) && (
                  <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
                    Boards
                  </h2>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {boards.map((b) => {
                    const isDoc = b.kind === "doc";
                    const statusProp =
                      typeof b.properties?.status === "string" && b.properties.status
                        ? b.properties.status
                        : null;
                    const tagsProp = Array.isArray(b.properties?.tags)
                      ? b.properties.tags.map(String).slice(0, 2)
                      : [];
                    return (
                      <Draggable key={b.id} item={{ kind: "scene", id: b.id }}>
                        <div className="group relative flex flex-col rounded-xl border border-stone-200 bg-surface shadow-xs transition hover:border-stone-300 hover:shadow-md">
                          <Link
                            href={isDoc ? `/d/${b.id}` : `/s/${b.id}`}
                            className="block after:absolute after:inset-0"
                            aria-label={b.title}
                          >
                            <div className="flex aspect-[16/10] items-center justify-center overflow-hidden rounded-t-xl border-b border-stone-100 bg-surface p-3">
                              {isDoc ? (
                                <span
                                  className="flex flex-col items-center gap-2 text-brand/70"
                                  aria-hidden
                                >
                                  <FileText className="h-9 w-9" strokeWidth={1.5} />
                                  <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand-strong uppercase">
                                    {statusProp ?? "Doc"}
                                  </span>
                                  {tagsProp.length > 0 && (
                                    <span className="max-w-[140px] truncate text-[10px] text-stone-400">
                                      {tagsProp.map((t) => `#${t}`).join(" ")}
                                    </span>
                                  )}
                                </span>
                              ) : b.thumbnailKey ? (
                                // biome-ignore lint/performance/noImgElement: private, permission-checked image
                                <img
                                  src={`/api/scenes/${b.id}/thumbnail?v=${b.version}`}
                                  alt=""
                                  className="board-thumb h-full w-full object-contain transition group-hover:scale-[1.02]"
                                  loading="lazy"
                                />
                              ) : (
                                <span
                                  className="flex flex-col items-center gap-1.5 text-stone-300"
                                  aria-hidden
                                >
                                  <LayoutDashboard className="h-8 w-8" strokeWidth={1.5} />
                                  <span className="text-xs text-stone-400">Empty board</span>
                                </span>
                              )}
                            </div>
                          </Link>
                          <div className="flex items-center gap-2 py-2.5 ps-3.5 pe-1.5">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-stone-900">
                                {b.title}
                              </div>
                              <div className="text-xs text-stone-500">
                                Edited {ago(b.updatedAt)}
                              </div>
                            </div>
                            {editable && (
                              <details className="relative z-10" data-menu>
                                <summary className={menuTrigger} aria-label="Board actions">
                                  {dots}
                                </summary>
                                <div className={cx(menuPanel, "bottom-10 mt-0 w-72")}>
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
                                  {sharer && (
                                    <ShareButton
                                      target={{ kind: "scene", id: b.id }}
                                      label="Share board"
                                      icon={
                                        <Share2 className="h-4 w-4 text-stone-500" aria-hidden />
                                      }
                                      className={menuItem}
                                    />
                                  )}
                                  <form action={deleteBoard}>
                                    <input type="hidden" name="sceneId" value={b.id} />
                                    <ConfirmButton
                                      message={`Delete board “${b.title}”?`}
                                      className={menuDanger}
                                    >
                                      <Trash2 className="h-4 w-4" aria-hidden />
                                      Delete board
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
