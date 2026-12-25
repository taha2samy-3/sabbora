import { notFound } from "next/navigation";
import { sceneForUser } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import { splitDocSlides } from "../../../../lib/doc-slides.ts";
import { requireUser } from "../../../../lib/session.ts";
import { DocSlidesView } from "./doc-slides-view.tsx";

type Props = { params: Promise<{ sceneId: string }> };

export default async function DocSlidesPage({ params }: Props) {
  const { sceneId } = await params;
  const { user } = await requireUser(`/d/${sceneId}/slides`);
  const access = await sceneForUser(getDb(), user, sceneId);
  if (access?.scene.kind !== "doc") notFound();

  const props = access.scene.properties ?? {};
  const dir: "auto" | "rtl" | "ltr" =
    props.dir === "rtl" || props.dir === "ltr" ? props.dir : "auto";
  const slides = splitDocSlides(access.scene.docMd ?? "");

  return <DocSlidesView sceneId={sceneId} title={access.scene.title} slides={slides} dir={dir} />;
}
