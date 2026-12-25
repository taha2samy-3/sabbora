// Living Git Sync pure helpers: HMAC SHA-256 verification, managed blocks & PR comments (Phase 6).
import { createHmac } from "node:crypto";
import { safeEqual } from "./crypto.ts";

export const MANAGED_START = "<!-- sabbora:managed:start -->";
export const MANAGED_END = "<!-- sabbora:managed:end -->";

/** Timing-safe GitHub `x-hub-signature-256` verification (`sha256=<hex>`). */
export function verifyGithubSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  return safeEqual(signatureHeader.trim(), expected);
}

/** Insert or update `sabbora_id` inside YAML frontmatter without disturbing other keys. */
export function injectSabboraFrontmatter(md: string, sceneId: string): string {
  const fmRe = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
  const m = fmRe.exec(md);
  if (m) {
    const body = m[1] ?? "";
    const updated = /^sabbora_id:/m.test(body)
      ? body.replace(/^sabbora_id:.*$/m, `sabbora_id: ${sceneId}`)
      : `${body}\nsabbora_id: ${sceneId}`;
    return `---\n${updated}\n---\n${md.slice(m[0].length)}`;
  }
  return `---\nsabbora_id: ${sceneId}\n---\n\n${md}`;
}

/** Replace content between `<!-- sabbora:managed:start -->` and `<!-- sabbora:managed:end -->`. */
export function replaceManagedBlock(md: string, nextContent: string): string {
  const start = md.indexOf(MANAGED_START);
  const end = md.indexOf(MANAGED_END);
  const block = `${MANAGED_START}\n${nextContent.trim()}\n${MANAGED_END}`;
  if (start !== -1 && end !== -1 && end > start) {
    return `${md.slice(0, start)}${block}${md.slice(end + MANAGED_END.length)}`;
  }
  return `${md.trimEnd()}\n\n${block}\n`;
}

export function buildDiagramPrComment(opts: {
  sceneId: string;
  title: string;
  appUrl: string;
  commitSha?: string | null;
}): string {
  const base = opts.appUrl.replace(/\/+$/, "");
  const sha = opts.commitSha ? ` (\`${opts.commitSha.slice(0, 7)}\`)` : "";
  return `### Sabbora Architecture Sync${sha}\n\nUpdated **${opts.title}** — [Open in Sabbora](${base}/s/${opts.sceneId})\n`;
}
