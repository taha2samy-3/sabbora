// Upload an image pasted or dropped into Markdown (a block or a note) as a board file, the
// same store and checks as images placed on the canvas (ADR 0038). Returns its path.
export async function uploadBoardImage(sceneId: string, file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  const fileId = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  const path = `/api/scenes/${sceneId}/files/${fileId}`;
  const res = await fetch(path, {
    method: "PUT",
    headers: { "content-type": file.type },
    body: bytes,
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error ?? `upload failed (${res.status})`);
  }
  return path;
}
