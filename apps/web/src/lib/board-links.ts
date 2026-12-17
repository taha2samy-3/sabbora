// Links to objects on the same board, written in Markdown as [label](#el=<elementId>) (P1.16).
// A plain GFM link, so the Markdown stays valid anywhere; inside Sabbora it jumps to the object.

const ELEMENT_HREF = /^#el=([A-Za-z0-9_-]{1,100})$/;

export const elementHref = (id: string) => `#el=${id}`;

/** the element id an href points to, or null for any other link */
export function elementIdFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const hash = href.slice(href.indexOf("#"));
  return ELEMENT_HREF.exec(hash)?.[1] ?? null;
}

/** [label](#el=id), with the label escaped so it can't break out of the link */
export function elementLinkMarkdown(label: string, id: string): string {
  const safe =
    label
      .replace(/[\\[\]]/g, (c) => `\\${c}`)
      .replace(/\s+/g, " ")
      .trim() || "object";
  return `[${safe}](${elementHref(id)})`;
}

/** every element id linked from a Markdown source */
export function linkedElementIds(source: string): string[] {
  const ids = new Set<string>();
  for (const m of source.matchAll(/\]\(#el=([A-Za-z0-9_-]{1,100})\)/g)) ids.add(m[1] as string);
  return [...ids];
}

// Links across boards (P2.6): /s/<sceneId>?el=<elementId>, the canonical deep link.
const SCENE_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** the deep link to a board, or to one object on it */
export function boardLink(origin: string, sceneId: string, elementId?: string): string {
  const base = `${origin}/s/${sceneId}`;
  return elementId ? `${base}?el=${encodeURIComponent(elementId)}` : base;
}

/**
 * The board (and object) an href points to, when it is a Sabbora board link on this origin.
 * Relative "/s/…" links count; links to other sites never do.
 */
export function parseBoardLink(
  href: string | null | undefined,
  origin: string,
): { sceneId: string; elementId: string | null } | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const m = /^\/s\/([^/]+)\/?$/.exec(url.pathname);
  const sceneId = m?.[1];
  if (!sceneId || !SCENE_ID.test(sceneId)) return null;
  const el = url.searchParams.get("el") ?? ELEMENT_HREF.exec(url.hash)?.[1] ?? null;
  return { sceneId, elementId: el && SCENE_ID.test(el) ? el : null };
}
