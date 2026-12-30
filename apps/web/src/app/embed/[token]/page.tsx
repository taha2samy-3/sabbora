// Public tokenized read-only embed view (`/embed/[token]`, Phase 4B).
import { createHash } from "node:crypto";
import { schema } from "@sabbora/db";
import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sceneForUser } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { canPublishEmbed } from "../../../lib/embeds.ts";
import { getEnv } from "../../../lib/env.ts";
import { DocPreview } from "../../d/[sceneId]/doc-preview.tsx";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

export default async function EmbedPage({ params }: Props) {
  const { token } = await params;
  if (!getEnv().PUBLIC_EMBEDS_ENABLED) notFound();
  if (!token.startsWith("sbe_") || token.length < 16) notFound();
  const hash = createHash("sha256").update(token).digest("hex");
  const db = getDb();

  const [row] = await db
    .select({
      embed: schema.embedLinks,
      scene: schema.scenes,
    })
    .from(schema.embedLinks)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.embedLinks.sceneId))
    .where(
      and(
        eq(schema.embedLinks.tokenHash, hash),
        isNull(schema.embedLinks.revokedAt),
        isNull(schema.scenes.deletedAt),
      ),
    )
    .limit(1);

  if (!row) notFound();
  // embeds made before expiry was required never expire: treat them as expired
  if (!row.embed.expiresAt || row.embed.expiresAt.getTime() < Date.now()) notFound();
  // the link lives only while its creator still owns the board (moved, unshared, left the company)
  if (!row.embed.createdBy) notFound();
  const [creator] = await db
    .select({
      id: schema.users.id,
      instanceRole: schema.users.instanceRole,
      status: schema.users.status,
    })
    .from(schema.users)
    .where(eq(schema.users.id, row.embed.createdBy))
    .limit(1);
  if (creator?.status !== "active") notFound();
  const creatorAccess = await sceneForUser(db, creator, row.scene.id);
  if (!canPublishEmbed(creatorAccess?.role)) notFound();

  const { scene } = row;
  const elements = (scene.data?.elements ?? []) as Record<string, unknown>[];
  const live = elements.filter((e) => !e.isDeleted);
  const texts = live
    .filter((e) => e.type === "text" && typeof e.text === "string" && typeof e.id === "string")
    .slice(0, 20)
    .map((e) => ({ id: String(e.id), text: String(e.text) }));

  return (
    <main data-testid="embed-view" className="min-h-dvh bg-surface p-4 text-stone-900">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex items-center justify-between border-b border-stone-200 pb-2">
          <h1 dir="auto" className="truncate text-base font-semibold">
            {scene.title}
          </h1>
          <span className="rounded bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500">
            Sabbora Embed · Read-only
          </span>
        </div>

        {scene.kind === "doc" ? (
          <DocPreview sceneId={scene.id} md={scene.docMd ?? ""} canEdit={false} dark={false} />
        ) : (
          <div className="space-y-4 rounded-xl border border-stone-200 bg-stone-50 p-6">
            <p className="text-xs text-stone-500">
              {live.length} element{live.length === 1 ? "" : "s"} on this board
            </p>
            {texts.length > 0 && (
              <ul className="space-y-1.5 text-sm text-stone-700">
                {texts.map((t) => (
                  <li key={t.id} dir="auto" className="rounded bg-surface p-2 shadow-xs">
                    {t.text}
                  </li>
                ))}
              </ul>
            )}
            <Link
              href={`/s/${scene.id}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-xs font-medium text-brand hover:underline"
            >
              Open interactive board in Sabbora →
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
