import { schema } from "@sabbora/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import { ArrowLeft, ArrowRight, FileText, LayoutDashboard, Printer } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { folderRoleFor } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { extractHeadings } from "../../../lib/doc-core.ts";
import { requireUser } from "../../../lib/session.ts";
import { AppHeader } from "../../app-header.tsx";
import { BookmarkButton } from "../../bookmark-button.tsx";
import { DocPreview } from "../../d/[sceneId]/doc-preview.tsx";
import { button, cx } from "../../ui.tsx";

type Props = {
  params: Promise<{ collectionId: string }>;
  searchParams: Promise<{ ch?: string }>;
};

export default async function BookReaderPage({ params, searchParams }: Props) {
  const { collectionId } = await params;
  const { ch } = await searchParams;
  const { user } = await requireUser(`/books/${collectionId}`);
  const db = getDb();
  const [folder] = await db
    .select()
    .from(schema.collections)
    .where(and(eq(schema.collections.id, collectionId), isNull(schema.collections.deletedAt)))
    .limit(1);
  if (!folder) notFound();
  const role = await folderRoleFor(db, user, folder.spaceId, folder.id);
  if (!role) notFound();

  const chapters = await db
    .select({
      id: schema.scenes.id,
      kind: schema.scenes.kind,
      title: schema.scenes.title,
      docMd: schema.scenes.docMd,
      thumbnailKey: schema.scenes.thumbnailKey,
      version: schema.scenes.version,
    })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.collectionId, folder.id), isNull(schema.scenes.deletedAt)))
    .orderBy(asc(schema.scenes.sortOrder), asc(schema.scenes.createdAt));

  const activeIdx = Math.max(0, ch ? chapters.findIndex((c) => c.id === ch) : 0);
  const active = chapters[activeIdx];
  const prev = activeIdx > 0 ? chapters[activeIdx - 1] : null;
  const next = activeIdx < chapters.length - 1 ? chapters[activeIdx + 1] : null;
  const headings = active?.kind === "doc" ? extractHeadings(active.docMd ?? "") : [];

  return (
    <>
      <AppHeader user={user} />
      <div className="flex h-[calc(100dvh-3.5rem)] bg-canvas">
        {/* Chapter sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-e border-stone-200 bg-surface md:flex">
          <div className="border-b border-stone-100 px-4 py-3">
            <Link
              href={`/spaces/${folder.spaceId}?folder=${folder.id}&view=book`}
              className="text-xs text-stone-500 hover:text-stone-900"
            >
              ← Back to folder
            </Link>
            <div className="mt-1 flex items-center justify-between gap-2">
              <h1 dir="auto" className="truncate text-sm font-semibold text-stone-900">
                {folder.name}
              </h1>
              <BookmarkButton
                kind="book"
                targetId={folder.id}
                label={folder.name}
                spaceId={folder.spaceId}
              />
            </div>
          </div>
          <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Chapters">
            <ol className="flex flex-col gap-0.5 text-sm">
              {chapters.map((c, idx) => (
                <li key={c.id}>
                  <Link
                    href={`/books/${folder.id}?ch=${c.id}`}
                    className={cx(
                      "flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors",
                      c.id === active?.id
                        ? "bg-brand-soft font-semibold text-brand-strong"
                        : "text-stone-600 hover:bg-stone-100",
                    )}
                  >
                    <span className="w-4 shrink-0 text-[10px] opacity-60">{idx + 1}</span>
                    {c.kind === "doc" ? (
                      <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                    ) : (
                      <LayoutDashboard className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                    )}
                    <span dir="auto" className="truncate">
                      {c.title}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
          <div className="flex gap-2 border-t border-stone-100 p-3">
            <a
              href={`/api/books/${folder.id}/export`}
              className={button("secondary", "sm", "flex-1")}
            >
              Export .md
            </a>
            <Link href={`/books/${folder.id}/print`} className={button("secondary", "sm")}>
              <Printer className="h-3.5 w-3.5" aria-hidden />
              PDF
            </Link>
          </div>
        </aside>

        {/* Central reading surface */}
        <main className="min-w-0 flex-1 overflow-y-auto">
          {!active ? (
            <div className="flex h-full items-center justify-center text-sm text-stone-500">
              This book has no chapters yet.
            </div>
          ) : (
            <div className="mx-auto max-w-[82ch] pb-16">
              <div className="flex items-center justify-end gap-2 px-6 pt-4">
                <Link
                  href={active.kind === "doc" ? `/d/${active.id}` : `/s/${active.id}`}
                  className={button("secondary", "sm")}
                >
                  Edit {active.kind === "doc" ? "doc" : "board"}
                </Link>
              </div>
              {active.kind === "doc" ? (
                <DocPreview
                  sceneId={active.id}
                  md={active.docMd ?? ""}
                  canEdit={false}
                  dark={false}
                />
              ) : (
                <div className="px-6 py-8">
                  <h2 dir="auto" className="mb-4 text-2xl font-bold text-stone-900">
                    {active.title}
                  </h2>
                  {active.thumbnailKey ? (
                    // biome-ignore lint/performance/noImgElement: private board thumbnail
                    <img
                      src={`/api/scenes/${active.id}/thumbnail?v=${active.version}`}
                      alt={active.title}
                      className="board-thumb w-full rounded-xl border border-stone-200 bg-surface p-4"
                    />
                  ) : (
                    <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-stone-300 text-sm text-stone-400">
                      Empty board — click Edit board to draw.
                    </div>
                  )}
                </div>
              )}

              <div className="mt-8 grid grid-cols-2 gap-3 border-t border-stone-200 px-6 pt-6">
                {prev ? (
                  <Link
                    href={`/books/${folder.id}?ch=${prev.id}`}
                    className="flex items-center gap-2 rounded-xl border border-stone-200 bg-surface p-3 text-xs hover:border-brand/40"
                  >
                    <ArrowLeft className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                    <div className="min-w-0">
                      <div className="text-stone-400">Previous</div>
                      <div dir="auto" className="truncate font-semibold text-stone-900">
                        {prev.title}
                      </div>
                    </div>
                  </Link>
                ) : (
                  <div />
                )}
                {next ? (
                  <Link
                    href={`/books/${folder.id}?ch=${next.id}`}
                    className="flex items-center justify-end gap-2 rounded-xl border border-stone-200 bg-surface p-3 text-end text-xs hover:border-brand/40"
                  >
                    <div className="min-w-0">
                      <div className="text-stone-400">Next</div>
                      <div dir="auto" className="truncate font-semibold text-stone-900">
                        {next.title}
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                  </Link>
                ) : (
                  <div />
                )}
              </div>
            </div>
          )}
        </main>

        {/* On-this-page ToC */}
        {headings.length > 0 && (
          <aside className="hidden w-52 shrink-0 overflow-y-auto border-s border-stone-200 bg-surface p-3 lg:block">
            <p className="mb-2 text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
              On this page
            </p>
            <ul className="flex flex-col gap-1 text-xs">
              {headings.map((h) => (
                <li key={h.slug} style={{ paddingInlineStart: `${(h.level - 1) * 10}px` }}>
                  <a
                    dir="auto"
                    href={`#${h.slug}`}
                    className="block truncate rounded px-1.5 py-1 text-stone-600 hover:bg-stone-100"
                  >
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </>
  );
}
