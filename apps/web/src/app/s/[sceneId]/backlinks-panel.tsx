"use client";
// Compact Backlinks & Outgoing Links section inside Excalidraw's Search sidebar tab (no tab bloat).
// Uses the same slot-portal MutationObserver pattern as LibrarySearch.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Link2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { goToElement } from "./board-links.ts";
import { LocalGraphWidget } from "./local-graph.tsx";

type Backlink = {
  from_board_id: string;
  from_board_title: string;
  from_element_id: string | null;
  to_element_id: string | null;
  kind: "board" | "element" | "note";
  url: string;
};

type OutgoingLink = {
  to_board_id: string;
  to_board_title: string;
  from_element_id: string | null;
  to_element_id: string | null;
  kind: "board" | "element" | "note";
  url: string;
};

type Props = {
  api: ExcalidrawImperativeAPI;
  sceneId: string;
  /** the Search tab is showing */
  open: boolean;
};

function useSearchSlot(open: boolean) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) {
      setSlot(null);
      return;
    }
    const attach = () => {
      const panel = document.querySelector<HTMLElement>(".default-sidebar .layer-ui__search");
      if (!panel) return;
      let el = panel.querySelector<HTMLElement>(":scope > .sab-backlinks");
      if (!el) {
        el = document.createElement("div");
        el.className = "sab-backlinks";
        panel.append(el);
      }
      setSlot((s) => (s === el ? s : el));
    };
    attach();
    const root = document.querySelector(".excalidraw") ?? document.body;
    const mo = new MutationObserver(attach);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [open]);
  return slot;
}

export function BacklinksPanel({ api, sceneId, open }: Props) {
  const slot = useSearchSlot(open);
  const [backlinks, setBacklinks] = useState<Backlink[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingLink[]>([]);
  const [broken, setBroken] = useState<{ target_id: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/scenes/${sceneId}/links`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        backlinks: Backlink[];
        outgoing: OutgoingLink[];
        broken?: { target_id: string }[];
      };
      setBacklinks(data.backlinks ?? []);
      setOutgoing(data.outgoing ?? []);
      setBroken(data.broken ?? []);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [sceneId]);

  useEffect(() => {
    if (open && !loaded) void load();
  }, [open, loaded, load]);

  if (!open || !slot) return null;

  return createPortal(
    <section
      aria-label="Board links and backlinks"
      data-testid="backlinks-panel"
      data-preview-root
      className="mt-3 border-t border-[var(--default-border-color)] pt-3 text-xs text-[var(--color-on-surface)]"
    >
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Link2 className="h-3.5 w-3.5 opacity-70" aria-hidden />
          Links &amp; Backlinks
        </span>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          title="Refresh links"
          aria-label="Refresh links"
          className="cursor-pointer rounded p-1 opacity-70 hover:bg-[var(--button-hover-bg)] hover:opacity-100 disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </div>

      {loading && !loaded ? (
        <p className="px-1 py-2 opacity-60">Loading links…</p>
      ) : backlinks.length === 0 && outgoing.length === 0 && broken.length === 0 ? (
        <p className="px-1 py-2 opacity-60">
          No cross-board links yet. Use <code>[[board]]</code> in Markdown or notes.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {backlinks.length > 0 && (
            <div>
              <div className="mb-1 flex items-center gap-1 px-1 text-[10px] font-semibold tracking-wide uppercase opacity-60">
                <ArrowDownLeft className="h-3 w-3" aria-hidden />
                Referenced by ({backlinks.length})
              </div>
              <ul className="flex flex-col gap-1">
                {backlinks.map((b) => (
                  <li
                    key={`${b.from_board_id}|${b.from_element_id ?? ""}|${b.to_element_id ?? ""}|${b.kind}`}
                  >
                    <Link
                      href={b.url}
                      className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--button-hover-bg)]"
                    >
                      <span dir="auto" className="truncate font-medium">
                        {b.from_board_title}
                      </span>
                      <span className="shrink-0 rounded bg-[var(--color-surface-low)] px-1.5 py-0.5 text-[10px] opacity-75">
                        {b.kind}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {outgoing.length > 0 && (
            <div>
              <div className="mb-1 flex items-center gap-1 px-1 text-[10px] font-semibold tracking-wide uppercase opacity-60">
                <ArrowUpRight className="h-3 w-3" aria-hidden />
                Links to ({outgoing.length})
              </div>
              <ul className="flex flex-col gap-1">
                {outgoing.map((o) => (
                  <li
                    key={`${o.to_board_id}|${o.from_element_id ?? ""}|${o.to_element_id ?? ""}|${o.kind}`}
                    className="flex items-center gap-1 rounded-md px-1 hover:bg-[var(--button-hover-bg)]"
                  >
                    <Link href={o.url} className="min-w-0 flex-1 truncate px-1 py-1.5 font-medium">
                      <span dir="auto">{o.to_board_title}</span>
                    </Link>
                    {o.from_element_id && (
                      <button
                        type="button"
                        onClick={() => goToElement(api, o.from_element_id as string)}
                        title="Focus source element on this board"
                        className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] opacity-70 hover:bg-[var(--color-surface-low)] hover:opacity-100"
                      >
                        Source
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {broken.length > 0 && (
            <div>
              <div className="mb-1 flex items-center gap-1 px-1 text-[10px] font-semibold tracking-wide text-red-600 uppercase">
                <AlertTriangle className="h-3 w-3" aria-hidden />
                Broken links ({broken.length})
              </div>
              <ul className="flex flex-col gap-1">
                {broken.map((br) => (
                  <li
                    key={br.target_id}
                    className="truncate rounded bg-red-50 px-2 py-1 font-mono text-[10px] text-red-700"
                  >
                    {br.target_id}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <LocalGraphWidget sceneId={sceneId} />
    </section>,
    slot,
  );
}
