/// <reference path="./turndown-plugin-gfm.d.ts" />
"use client";
// "Paste as Markdown" (spec 01 §2): what was pasted, as Markdown. HTML from GitHub, Notion or
// Google Docs keeps its tables, code and lists through turndown + its GFM plugin (loaded on first
// use). turndown parses into an inert document: nothing in the HTML runs or loads.
import { looksLikeMarkdown } from "./markdown.ts";

/** Excalidraw's own clipboard (copied shapes) is JSON: never offered as Markdown */
const isExcalidrawClipboard = (text: string) => /^\s*\{\s*"type"\s*:\s*"excalidraw/.test(text);

export async function htmlToMarkdown(html: string): Promise<string> {
  const [{ default: TurndownService }, gfm] = await Promise.all([
    import("turndown"),
    import("turndown-plugin-gfm"),
  ]);
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
  });
  td.use(gfm.gfm);
  td.remove(["script", "style", "noscript", "iframe", "object", "embed"]);
  return td.turndown(html).trim();
}

/**
 * What to offer for a paste: the Markdown to use, or null when it isn't Markdown-like.
 * HTML wins when its Markdown has structure (a table copied from a web page); otherwise the text.
 */
export async function pasteOffer(text: string, html: string): Promise<string | null> {
  if (!text.trim() || isExcalidrawClipboard(text)) return null;
  if (html.trim()) {
    try {
      const md = await htmlToMarkdown(html);
      if (md && looksLikeMarkdown(md)) return md;
    } catch {
      // fall back to the plain text
    }
  }
  return looksLikeMarkdown(text) ? text.replace(/\r\n?/g, "\n") : null;
}
