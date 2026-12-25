import { schema } from "@sabbora/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { folderRoleFor } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import { requireUser } from "../../../../lib/session.ts";
import { DocPreview } from "../../../d/[sceneId]/doc-preview.tsx";
import { PrintTrigger } from "./print-trigger.tsx";

type Props = { params: Promise<{ collectionId: string }> };

// Dedicated print-ready view for true Arabic RTL PDF export (via browser Print or Chromium worker).
export default async function BookPrintPage({ params }: Props) {
  const { collectionId } = await params;
  const { user } = await requireUser(`/books/${collectionId}/print`);
  const db = getDb();
  const [folder] = await db
    .select()
    .from(schema.collections)
    .where(and(eq(schema.collections.id, collectionId), isNull(schema.collections.deletedAt)))
    .limit(1);
  if (!folder) notFound();
  if (!(await folderRoleFor(db, user, folder.spaceId, folder.id))) notFound();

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

  return (
    <div dir="auto" className="min-h-dvh bg-white text-stone-900">
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b border-stone-200 bg-white px-6 py-3">
        <span className="text-sm font-semibold">{folder.name} — Print / PDF View</span>
        <PrintTrigger backHref={`/books/${folder.id}`} />
      </div>
      <div className="mx-auto max-w-[78ch] py-8">
        <section className="mb-10 border-b border-stone-200 px-6 pb-8">
          <h1 dir="auto" className="text-3xl font-bold">
            {folder.name}
          </h1>
          <ol className="mt-4 list-decimal space-y-1 ps-6 text-sm text-stone-600">
            {chapters.map((c) => (
              <li key={c.id} dir="auto">
                {c.title}
              </li>
            ))}
          </ol>
        </section>
        {chapters.map((c) => (
          <section key={c.id} className="sab-book-chapter">
            {c.kind === "doc" ? (
              <DocPreview sceneId={c.id} md={c.docMd ?? ""} canEdit={false} dark={false} />
            ) : (
              <div className="px-6 py-6">
                <h2 dir="auto" className="mb-4 text-xl font-bold">
                  {c.title}
                </h2>
                {c.thumbnailKey && (
                  // biome-ignore lint/performance/noImgElement: private board thumbnail
                  <img
                    src={`/api/scenes/${c.id}/thumbnail?v=${c.version}`}
                    alt={c.title}
                    className="w-full rounded-lg border border-stone-200 p-3"
                  />
                )}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
