import { schema } from "@sabbora/db";
import { canGrant } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { collectionInSpace, folderRoleFor, sceneForUser } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { requireUser } from "../../../lib/session.ts";
import { DocEditor } from "./doc-editor.tsx";

type Props = { params: Promise<{ sceneId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { sceneId } = await params;
  return {
    title: "Doc · Sabbora",
    robots: { index: false },
    other: { "sabbora-doc": sceneId },
  };
}

export default async function DocPage({ params }: Props) {
  const { sceneId } = await params;
  const { user } = await requireUser(`/d/${sceneId}`);
  const db = getDb();
  const access = await sceneForUser(db, user, sceneId);
  if (!access) notFound();
  const { scene, role } = access;
  if (scene.kind !== "doc") redirect(`/s/${scene.id}`);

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

  return (
    <DocEditor
      sceneId={scene.id}
      spaceId={scene.spaceId}
      initialTitle={scene.title}
      initialMd={scene.docMd ?? ""}
      initialProperties={scene.properties ?? {}}
      initialVersion={scene.version}
      role={role}
      canShare={canGrant(role, "viewer")}
      backHref={crumbs.at(-1)?.href ?? "/"}
      crumbs={crumbs}
    />
  );
}
