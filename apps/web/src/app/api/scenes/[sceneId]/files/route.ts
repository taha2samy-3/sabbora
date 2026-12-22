// Direct binary/multipart image & SVG upload endpoint for AI/MCP clients & scripts (avoids
// inflating 5–10 MB images into base64 JSON-RPC payloads). Authenticates with Bearer `sab_…`
// token or normal browser session. Bodies are read with a hard cap, never buffered whole first.
import { imageMarkdown } from "@sabbora/rich-blocks/images";
import type { NextRequest } from "next/server";
import { userFromBearer } from "../../../../../lib/api-tokens.ts";
import { getDb } from "../../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { storeImage } from "../../../../../lib/mcp/board-ops.ts";
import { MAX_FILE_BYTES } from "../../../../../lib/scene-data.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

/** Room for the multipart boundaries, headers and a short `name` field around the file. */
const MULTIPART_ENVELOPE = 64 * 1024;

/** Read the body, stopping with 413 as soon as it passes `max` (Content-Length or not). */
async function readCapped(req: NextRequest, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > max) throw new HttpError(413, "the picture is too large (10 MB at most)");
  if (!req.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(413, "the picture is too large (10 MB at most)");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const db = getDb();
    const authHeader = req.headers.get("authorization");
    let actor: {
      user: { id: string; name: string; email: string; instanceRole: string };
      scope: "read" | "write";
      allowedSpaceIds?: string[] | null;
      allowedCollectionIds?: string[] | null;
      allowedSceneIds?: string[] | null;
    };
    if (authHeader?.toLowerCase().startsWith("bearer ")) {
      const tok = await userFromBearer(db, authHeader);
      actor = tok;
    } else {
      // a browser session: only from our own pages (the Teams cookie is SameSite=None)
      assertSameOrigin(req);
      const user = await requireApiUser();
      actor = { user, scope: "write" };
    }
    // refuse read-only tokens before reading up to 10 MB of body
    if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");

    const { sceneId } = await params;
    const contentType = req.headers.get("content-type") ?? "";
    let bytes: Uint8Array;
    let declaredMime: string | undefined;
    let name = req.nextUrl.searchParams.get("name") ?? "image";

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const raw = await readCapped(req, MAX_FILE_BYTES + MULTIPART_ENVELOPE);
      const form = await new Response(raw, {
        headers: { "content-type": contentType },
      }).formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "missing multipart `file` field");
      if (file.size > MAX_FILE_BYTES)
        throw new HttpError(413, "the picture is too large (10 MB at most)");
      bytes = new Uint8Array(await file.arrayBuffer());
      declaredMime = file.type || undefined;
      if (typeof form.get("name") === "string" && String(form.get("name")).trim()) {
        name = String(form.get("name")).trim();
      } else if (file.name) {
        name = file.name.replace(/\.[^.]+$/, "");
      }
    } else {
      bytes = await readCapped(req, MAX_FILE_BYTES);
      const clean = contentType.split(";")[0]?.trim();
      declaredMime = clean && clean !== "application/octet-stream" ? clean : undefined;
    }

    const stored = await storeImage(db, actor, sceneId, bytes, declaredMime);
    const path = `/api/scenes/${sceneId}/files/${stored.fileId}`;
    return Response.json(
      {
        file_id: stored.fileId,
        mime_type: stored.mimeType,
        width: stored.size.width,
        height: stored.size.height,
        raw_width: stored.rawSize.width,
        raw_height: stored.rawSize.height,
        deduplicated: stored.deduplicated,
        path,
        markdown: imageMarkdown(name, path),
        ...(stored.warnings.length ? { warnings: stored.warnings } : {}),
      },
      { status: 201 },
    );
  });
}
