import { schema } from "@sabbora/db";
import { desc, isNull } from "drizzle-orm";
import { FileText } from "lucide-react";
import Link from "next/link";
import { folderRoleFor } from "../../lib/access.ts";
import { getDb } from "../../lib/db.ts";
import { ensurePersonalSpace } from "../../lib/provision.ts";
import { requireUser } from "../../lib/session.ts";
import { AppHeader } from "../app-header.tsx";
import { EmptyState, Page, PageHeader } from "../ui.tsx";
import { PdfUploadForm } from "./pdf-upload-form.tsx";

export default async function PdfsPage() {
  const { user } = await requireUser("/pdfs");
  const db = getDb();
  const personalSpaceId = await ensurePersonalSpace(db, user.id);

  const rows = await db
    .select()
    .from(schema.pdfDocuments)
    .where(isNull(schema.pdfDocuments.deletedAt))
    .orderBy(desc(schema.pdfDocuments.createdAt))
    .limit(100);

  const visible = [];
  for (const r of rows) {
    if (await folderRoleFor(db, user, r.spaceId, r.collectionId ?? null)) visible.push(r);
  }

  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          title="Reference PDFs"
          description="Upload books and RFCs to annotate pages and insert deep-link citations like [p.297](/pdf/...#page=297)."
        />
        <PdfUploadForm spaceId={personalSpaceId} />
        {visible.length === 0 ? (
          <EmptyState icon={<FileText className="h-6 w-6" aria-hidden />} title="No PDFs yet">
            Upload a PDF above to start capturing page-linked highlights.
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((pdf) => (
              <li key={pdf.id}>
                <Link
                  href={`/pdf/${pdf.id}`}
                  className="flex flex-col gap-1 rounded-xl border border-stone-200 bg-surface p-4 transition-colors hover:border-brand/50"
                >
                  <span dir="auto" className="truncate font-semibold text-stone-900">
                    {pdf.title}
                  </span>
                  <span className="text-xs text-stone-500">
                    {(pdf.sizeBytes / 1024).toFixed(0)} KB
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Page>
    </>
  );
}
