"use client";
// Scrollable HTML DOM preview for Markdown Docs (real typography, Arabic RTL/BiDi, sanitized HTML,
// GitHub alerts, lazy Mermaid SVG images, clickable task checkboxes, and transclusion EmbedCards).
import { markdownToHtml, toggleTask } from "@sabbora/rich-blocks/markdown";
import { renderMermaid } from "@sabbora/rich-blocks/mermaid";
import { svgDataUrl } from "@sabbora/rich-blocks/render";
import { useEffect, useMemo, useRef } from "react";
import {
  type DocTransclusion,
  extractTransclusions,
  slugifyHeading,
} from "../../../lib/doc-core.ts";
import { EmbedCard } from "./embed-card.tsx";

type Segment =
  | { kind: "html"; html: string; key: string }
  | { kind: "embed"; embed: DocTransclusion; key: string };

function splitSegments(md: string): Segment[] {
  const embeds = extractTransclusions(md);
  if (!embeds.length) {
    return [{ kind: "html", html: markdownToHtml(md, "auto", { alerts: true }), key: "full" }];
  }
  const out: Segment[] = [];
  let cursor = 0;
  for (let i = 0; i < embeds.length; i++) {
    const emb = embeds[i] as DocTransclusion;
    const idx = md.indexOf(emb.raw, cursor);
    if (idx === -1) continue;
    const before = md.slice(cursor, idx);
    if (before.trim()) {
      out.push({
        kind: "html",
        html: markdownToHtml(before, "auto", { alerts: true }),
        key: `md-${cursor}`,
      });
    }
    out.push({ kind: "embed", embed: emb, key: `emb-${idx}-${emb.targetId}` });
    cursor = idx + emb.raw.length;
  }
  const tail = md.slice(cursor);
  if (tail.trim()) {
    out.push({
      kind: "html",
      html: markdownToHtml(tail, "auto", { alerts: true }),
      key: `md-${cursor}`,
    });
  }
  return out;
}

export function DocPreview({
  sceneId,
  md,
  canEdit,
  dark,
  onChangeMd,
}: {
  sceneId: string;
  md: string;
  canEdit: boolean;
  dark: boolean;
  onChangeMd?: (next: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const segments = useMemo(() => splitSegments(md), [md]);

  // Add stable heading IDs for ToC links + hydrate ```mermaid code blocks into inert <img> SVGs
  useEffect(() => {
    const root = containerRef.current;
    if (!root || segments.length === 0) return;

    const seen = new Map<string, number>();
    for (const h of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
      const base = slugifyHeading(h.textContent ?? "");
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      h.id = n === 0 ? base : `${base}-${n}`;
    }

    const boxes = root.querySelectorAll<HTMLInputElement>("input[type='checkbox']");
    boxes.forEach((box, idx) => {
      box.disabled = !canEdit;
      box.dataset.taskIndex = String(idx);
    });

    let cancelled = false;
    const mermaidBlocks = root.querySelectorAll<HTMLElement>("pre > code.language-mermaid");
    for (const code of mermaidBlocks) {
      const pre = code.parentElement;
      if (!pre || pre.dataset.mermaidDone === "1") continue;
      pre.dataset.mermaidDone = "1";
      const src = code.textContent ?? "";
      if (!src.trim()) continue;
      const color = dark ? "#e5e7eb" : "#1e1e1e";
      void renderMermaid(src, {
        look: "clean",
        fontFamily: "'IBM Plex Sans Arabic', ui-sans-serif, sans-serif",
        color,
      }).then((res) => {
        if (cancelled || !pre.isConnected) return;
        if (res.ok) {
          const wrap = document.createElement("div");
          wrap.className =
            "my-4 flex justify-center overflow-x-auto rounded-xl border border-stone-200 bg-surface p-4";
          const img = document.createElement("img");
          img.src = svgDataUrl(res.svg);
          img.alt = "Mermaid diagram";
          img.style.maxWidth = "100%";
          img.style.height = "auto";
          wrap.append(img);
          pre.replaceWith(wrap);
        } else {
          const err = document.createElement("p");
          err.className = "mb-1 text-xs text-red-600";
          err.textContent = `Mermaid error: ${res.error}`;
          pre.before(err);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [segments, canEdit, dark]);

  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (
      target.tagName === "INPUT" &&
      (target as HTMLInputElement).type === "checkbox" &&
      canEdit &&
      onChangeMd
    ) {
      const idx = Number.parseInt((target as HTMLInputElement).dataset.taskIndex ?? "-1", 10);
      if (idx >= 0) {
        const next = toggleTask(md, idx);
        if (next !== null) onChangeMd(next);
      }
    }
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native checkboxes handle keyboard events
    <article
      ref={containerRef}
      onClick={onClick}
      data-testid="doc-preview"
      className="note-md sab-doc-prose mx-auto w-full max-w-[78ch] px-6 py-8 text-[15px] leading-relaxed text-stone-800"
    >
      {segments.map((seg) =>
        seg.kind === "embed" ? (
          <EmbedCard key={seg.key} sceneId={sceneId} embed={seg.embed} />
        ) : (
          <div
            key={seg.key}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: output is sanitized by rehype-sanitize inside markdownToHtml
            dangerouslySetInnerHTML={{ __html: seg.html }}
          />
        ),
      )}
    </article>
  );
}
