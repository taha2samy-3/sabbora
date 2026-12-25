// Printable landscape PDF slide deck view for a board's frames (Phase 4B).
import { notFound } from "next/navigation";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { requireUser } from "../../../../../lib/session.ts";
import { slidesFromElements } from "../../../../../lib/zip-and-slides.ts";
import { PrintTrigger } from "../../../../books/[collectionId]/print/print-trigger.tsx";

type Props = { params: Promise<{ sceneId: string }> };

export default async function BoardSlidesPrintPage({ params }: Props) {
  const { sceneId } = await params;
  const { user } = await requireUser(`/s/${sceneId}/slides/print`);
  const access = await sceneForUser(getDb(), user, sceneId);
  if (!access) notFound();

  const slides = slidesFromElements(
    access.scene.title,
    (access.scene.data?.elements ?? []) as Record<string, unknown>[],
  );

  return (
    <div className="min-h-dvh bg-white p-8 text-stone-900">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <h1 dir="auto" className="text-lg font-semibold">
          {access.scene.title} — Slides PDF
        </h1>
        <PrintTrigger backHref={`/s/${sceneId}`} />
      </div>
      <div className="space-y-8">
        {slides.map((s, idx) => (
          <section
            key={`slide-${s.title}-${s.bullets.join("|").slice(0, 24)}`}
            className="break-after-page rounded-2xl border border-stone-300 bg-white p-10 shadow-xs print:rounded-none print:border-0 print:shadow-none"
          >
            <p className="mb-3 text-xs font-medium text-stone-400">
              Slide {idx + 1} / {slides.length}
            </p>
            <h2 dir="auto" className="mb-6 text-3xl font-bold text-stone-900">
              {s.title}
            </h2>
            <ul className="space-y-3 text-lg text-stone-700">
              {s.bullets.map((b) => (
                <li key={`b-${b}`} dir="auto">
                  • {b}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
