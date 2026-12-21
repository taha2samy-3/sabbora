// Direct binary/multipart image & SVG upload endpoint for AI/MCP clients & scripts (avoids
// inflating 5–10 MB images into base64 JSON-RPC payloads). Authenticates with Bearer `sab_…`
// token or normal browser session.
import { imageMarkdown } from "@sabbora/rich-blocks/images";
import type { NextRequest } from "next/server";
import { userFromBearer } from "../../../../../lib/api-tokens.ts";
import { getDb } from "../../../../../lib/db.ts";
import { HttpError, handle, readBody, requireApiUser } from "../../../../../lib/http.ts";
import { storeImage } from "../../../../../lib/mcp/board-ops.ts";
import { MAX_FILE_BYTES } from "../../../../../lib/scene-data.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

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
      const user = await requireApiUser();
      actor = { user, scope: "write" };
    }

    const { sceneId } = await params;
    const contentType = req.headers.get("content-type") ?? "";
    let bytes: Uint8Array;
    let declaredMime: string | undefined;
    let name = req.nextUrl.searchParams.get("name") ?? "image";

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await req.formData();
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
      bytes = await readBody(req, MAX_FILE_BYTES);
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
