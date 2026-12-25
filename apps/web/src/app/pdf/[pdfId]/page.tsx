import { schema } from "@sabbora/db";
import { canComment } from "@sabbora/shared";
import { and, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { folderRoleFor } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { requireUser } from "../../../lib/session.ts";
import { AppHeader } from "../../app-header.tsx";
import { PdfViewer } from "./pdf-viewer.tsx";

type Props = { params: Promise<{ pdfId: string }> };

export default async function PdfPage({ params }: Props) {
  const { pdfId } = await params;
  const { user } = await requireUser(`/pdf/${pdfId}`);
  const db = getDb();
  const [doc] = await db
    .select()
    .from(schema.pdfDocuments)
    .where(and(eq(schema.pdfDocuments.id, pdfId), isNull(schema.pdfDocuments.deletedAt)))
    .limit(1);
  if (!doc) notFound();
  const role = await folderRoleFor(db, user, doc.spaceId, doc.collectionId ?? null);
  if (!role) notFound();

  return (
    <>
      <AppHeader user={user} />
      <PdfViewer pdfId={doc.id} title={doc.title} canComment={canComment(role)} />
    </>
  );
}
