import { schema } from "@sabbora/db";
import { canGrant } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { collectionInSpace, folderRoleFor, sceneForUser } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { referencedFileIds } from "../../../lib/scene-data.ts";
import { requireUser } from "../../../lib/session.ts";
import { BoardEditor } from "./board-editor.tsx";

type Props = {
  params: Promise<{ sceneId: string }>;
  searchParams: Promise<{ el?: string | string[]; doc?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { sceneId } = await params;
  return {
    title: `Board · Sabbora`,
    robots: { index: false },
    other: { "sabbora-scene": sceneId },
  };
}

export default async function BoardPage({ params, searchParams }: Props) {
  const { sceneId } = await params;
  const { el, doc } = await searchParams;
  const focus = typeof el === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(el) ? el : null;
  const initialDocId = typeof doc === "string" && /^scn_[0-9a-z]{20}$/.test(doc) ? doc : null;
  const { user } = await requireUser(`/s/${sceneId}${focus ? `?el=${focus}` : ""}`);
  const access = await sceneForUser(getDb(), user, sceneId);
  if (!access) notFound();
  const { scene, role } = access;
  if (scene.kind === "doc") redirect(`/d/${scene.id}`);
  const db = getDb();

  // where the board lives, for the breadcrumb: only the part this person may open
  const crumbs: { label: string; href: string }[] = [];
  if (await folderRoleFor(db, user, scene.spaceId, scene.collectionId ?? null)) {
    const [space] = await db
      .select()
      .from(schema.spaces)
      .where(eq(schema.spaces.id, scene.spaceId));
    const folders: { label: string; href: string }[] = [];
    let c = scene.collectionId
      ? await collectionInSpace(db, scene.collectionId, scene.spaceId)
      : null;
    for (let depth = 0; c && depth < 20; depth++) {
      folders.unshift({ label: c.name, href: `/spaces/${scene.spaceId}?folder=${c.id}` });
      c = c.parentId ? await collectionInSpace(db, c.parentId, scene.spaceId) : null;
    }
    crumbs.push({
      label:
        space?.type === "personal" && space.ownerUserId === user.id
          ? "My boards"
          : (space?.name ?? "Space"),
      href: `/spaces/${scene.spaceId}`,
    });
    crumbs.push(...folders);
  } else {
    crumbs.push({ label: "Shared with me", href: "/shared" });
  }
  const backHref = crumbs.at(-1)?.href ?? "/";

  return (
    <BoardEditor
      sceneId={scene.id}
      spaceId={scene.spaceId}
      title={scene.title}
      version={scene.version}
      elements={scene.data.elements}
      appState={scene.data.appState}
      fileIds={referencedFileIds(scene.data.elements)}
      canShare={canGrant(role, "viewer")}
      role={role}
      backHref={backHref}
      crumbs={crumbs}
      userName={user.name}
      focusElementId={focus}
      initialDocId={initialDocId}
    />
  );
}
