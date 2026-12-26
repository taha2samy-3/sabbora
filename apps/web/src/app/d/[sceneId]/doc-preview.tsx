"use client";
// Scrollable HTML DOM preview for Markdown Docs (real typography, Arabic RTL/BiDi, sanitized HTML,
// GitHub alerts, lazy Mermaid SVG images, clickable task checkboxes, and transclusion EmbedCards).
import { markdownToHtml, toggleTask } from "@sabbora/rich-blocks/markdown";
import { renderMermaid } from "@sabbora/rich-blocks/mermaid";
import { svgDataUrl } from "@sabbora/rich-blocks/render";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type DocTransclusion,
  extractTransclusions,
  slugifyHeading,
} from "../../../lib/doc-core.ts";
import { EmbedCard } from "./embed-card.tsx";

const AUDIO_LINK_RE = /\/api\/scenes\/scn_[0-9a-z]{20}\/audio\/[a-z0-9_]+/g;

type Segment =
  | { kind: "html"; html: string; key: string }
  | { kind: "embed"; embed: DocTransclusion; key: string };

function splitSegments(md: string, dir: "auto" | "rtl" | "ltr"): Segment[] {
  const embeds = extractTransclusions(md);
  if (!embeds.length) {
    return [
      {
        kind: "html",
        html: markdownToHtml(md, dir, { alerts: true }),
        key: "full",
      },
    ];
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
        html: markdownToHtml(before, dir, { alerts: true }),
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
      html: markdownToHtml(tail, dir, { alerts: true }),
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
  dir = "auto",
  onChangeMd,
}: {
  sceneId: string;
  md: string;
  canEdit: boolean;
  dark: boolean;
  dir?: "auto" | "rtl" | "ltr";
  onChangeMd?: (next: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const segments = useMemo(() => splitSegments(md, dir), [md, dir]);
  const audioUrls = useMemo(() => [...new Set(md.match(AUDIO_LINK_RE) ?? [])], [md]);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [headingCount, setHeadingCount] = useState(0);
  const scrolledTaskRef = useRef(false);

  // Add stable heading IDs for ToC links + foldable H1-H3 toggles + hydrate ```mermaid blocks
  useEffect(() => {
    const root = containerRef.current;
    if (!root || segments.length === 0) return;

    const seen = new Map<string, number>();
    const allHeadings = [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")];
    for (const h of allHeadings) {
      const base = slugifyHeading(h.textContent ?? "");
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      h.id = n === 0 ? base : `${base}-${n}`;
    }
    setHeadingCount(allHeadings.filter((h) => ["H1", "H2", "H3"].includes(h.tagName)).length);

    // Inject lightweight fold buttons on H1-H3 headings (idempotent).
    for (const h of allHeadings) {
      if (!["H1", "H2", "H3"].includes(h.tagName)) continue;
      if (h.querySelector(".sab-fold-btn")) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sab-fold-btn";
      btn.dataset.foldId = h.id;
      btn.setAttribute("aria-label", "Toggle section");
      btn.setAttribute("aria-expanded", folded.has(h.id) ? "false" : "true");
      btn.textContent = folded.has(h.id) ? "▸" : "▾";
      btn.style.cssText =
        "margin-inline-end:0.4rem;border:0;background:transparent;color:inherit;opacity:0.5;cursor:pointer;font-size:0.85em;padding:0 0.15rem;";
      h.prepend(btn);
    }

    // Apply current fold visibility across flat DOM siblings inside each HTML segment.
    for (const segEl of root.querySelectorAll<HTMLElement>("[data-md-segment]")) {
      let hiddenBelowLevel: number | null = null;
      for (const child of segEl.children) {
        const el = child as HTMLElement;
        const m = /^H([1-6])$/.exec(el.tagName);
        if (m) {
          const level = Number(m[1]);
          if (hiddenBelowLevel !== null && level <= hiddenBelowLevel) {
            hiddenBelowLevel = null;
          }
          el.style.display = hiddenBelowLevel !== null ? "none" : "";
          const btn = el.querySelector<HTMLButtonElement>(".sab-fold-btn");
          if (btn) {
            const isFolded = folded.has(el.id);
            btn.textContent = isFolded ? "▸" : "▾";
            btn.setAttribute("aria-expanded", isFolded ? "false" : "true");
          }
          if (hiddenBelowLevel === null && folded.has(el.id)) {
            hiddenBelowLevel = level;
          }
        } else {
          el.style.display = hiddenBelowLevel !== null ? "none" : "";
        }
      }
    }

    const boxes = root.querySelectorAll<HTMLInputElement>("input[type='checkbox']");
    boxes.forEach((box, idx) => {
      box.disabled = !canEdit;
      box.dataset.taskIndex = String(idx);
    });

    // Jump & briefly highlight target task when opened via /d/[sceneId]?task=<idx> from /tasks.
    if (!scrolledTaskRef.current && window.location.pathname === `/d/${sceneId}`) {
      const rawTask = new URLSearchParams(window.location.search).get("task");
      const taskIdx = rawTask !== null ? Number.parseInt(rawTask, 10) : Number.NaN;
      if (Number.isInteger(taskIdx) && taskIdx >= 0) {
        const targetBox = boxes[taskIdx];
        if (targetBox) {
          scrolledTaskRef.current = true;
          const row = targetBox.closest("li") ?? targetBox;
          row.scrollIntoView({ behavior: "smooth", block: "center" });
          const prevTransition = row.style.transition;
          const prevBg = row.style.background;
          const prevRadius = row.style.borderRadius;
          const prevOutline = row.style.outline;
          row.style.transition = "background 300ms ease, outline-color 300ms ease";
          row.style.background = "var(--color-brand-soft)";
          row.style.borderRadius = "6px";
          row.style.outline = "2px solid var(--color-brand)";
          window.setTimeout(() => {
            row.style.background = prevBg;
            row.style.outline = prevOutline;
            row.style.borderRadius = prevRadius;
            row.style.transition = prevTransition;
          }, 2400);
        }
      }
    }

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
  }, [segments, canEdit, dark, folded, sceneId]);

  // Unfold automatically when navigating to a #heading hash link (e.g. from ToC outline).
  useEffect(() => {
    const onHash = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      if (!id) return;
      setFolded((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const collapseAll = () => {
    const root = containerRef.current;
    if (!root) return;
    const ids = new Set<string>();
    for (const h of root.querySelectorAll<HTMLElement>("h1[id],h2[id],h3[id]")) {
      if (h.id) ids.add(h.id);
    }
    setFolded(ids);
  };

  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const foldBtn = target.closest<HTMLButtonElement>(".sab-fold-btn");
    if (foldBtn?.dataset.foldId) {
      const id = foldBtn.dataset.foldId;
      setFolded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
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
    // biome-ignore lint/a11y/useKeyWithClickEvents: native checkboxes and fold buttons handle keyboard events
    <article
      ref={containerRef}
      dir={dir === "auto" ? undefined : dir}
      onClick={onClick}
      data-testid="doc-preview"
      data-preview-root
      className="note-md sab-doc-prose mx-auto w-full max-w-[78ch] px-6 py-8 text-[15px] leading-relaxed text-stone-800"
    >
      {headingCount >= 2 && (
        <div className="mb-3 flex justify-end gap-2 text-[11px] text-stone-500">
          {folded.size > 0 ? (
            <button
              type="button"
              data-testid="expand-all-headings"
              onClick={() => setFolded(new Set())}
              className="cursor-pointer rounded px-2 py-0.5 hover:bg-stone-100 hover:text-stone-900"
            >
              Expand all
            </button>
          ) : (
            <button
              type="button"
              data-testid="collapse-all-headings"
              onClick={collapseAll}
              className="cursor-pointer rounded px-2 py-0.5 hover:bg-stone-100 hover:text-stone-900"
            >
              Collapse all
            </button>
          )}
        </div>
      )}
      {segments.map((seg) =>
        seg.kind === "embed" ? (
          <EmbedCard key={seg.key} sceneId={sceneId} embed={seg.embed} />
        ) : (
          <div
            key={seg.key}
            data-md-segment="1"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: output is sanitized by rehype-sanitize inside markdownToHtml
            dangerouslySetInnerHTML={{ __html: seg.html }}
          />
        ),
      )}
      {audioUrls.length > 0 && (
        <section className="mt-6 space-y-2 border-t border-stone-200 pt-4">
          <p className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
            Voice notes
          </p>
          {audioUrls.map((url) => (
            // biome-ignore lint/a11y/useMediaCaption: user-recorded voice note memo
            <audio key={url} controls src={url} className="w-full" />
          ))}
        </section>
      )}
    </article>
  );
}
