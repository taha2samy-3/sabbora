"use client";
// Obsidian-style Hover Page Preview for internal /d/[id] and /s/[id] links.
// Scoped to containers marked with [data-preview-root] to avoid noisy card popups on dashboards.
import { FileText, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type PreviewPayload = {
  id: string;
  kind: "board" | "doc";
  title: string;
  status: string | null;
  tags: string[];
  aliases: string[];
  excerpt: string;
  elementCount: number;
  thumbnailUrl: string | null;
  url: string;
};

const cache = new Map<string, PreviewPayload>();
const LINK_ID_RE = /^\/(?:s|d)\/(scn_[0-9a-z]{20})(?:[?#]|$)/;

export function PagePreviewLayer() {
  const [data, setData] = useState<PreviewPayload | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveredCard = useRef(false);
  const activeId = useRef<string | null>(null);

  useEffect(() => {
    const clearTimers = () => {
      if (showTimer.current) clearTimeout(showTimer.current);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      showTimer.current = null;
      hideTimer.current = null;
    };

    const scheduleHide = () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => {
        if (!hoveredCard.current) {
          activeId.current = null;
          setData(null);
          setPos(null);
        }
      }, 180);
    };

    const onOver = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor?.closest("[data-preview-root]")) return;
      let path: string;
      try {
        const u = new URL(anchor.href, window.location.href);
        if (u.origin !== window.location.origin) return;
        path = u.pathname;
      } catch {
        return;
      }
      const m = LINK_ID_RE.exec(path);
      if (!m?.[1]) return;
      const id = m[1];
      if (hideTimer.current) {
        clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
      if (activeId.current === id) return;
      if (showTimer.current) clearTimeout(showTimer.current);

      const rect = anchor.getBoundingClientRect();
      showTimer.current = setTimeout(async () => {
        activeId.current = id;
        const left = Math.min(window.innerWidth - 320, Math.max(12, rect.left));
        const below = rect.bottom + 8;
        const top = below + 220 > window.innerHeight ? Math.max(12, rect.top - 220) : below;

        let payload = cache.get(id);
        if (!payload) {
          try {
            const res = await fetch(`/api/preview/${id}`, { cache: "no-store" });
            if (!res.ok) return;
            payload = (await res.json()) as PreviewPayload;
            cache.set(id, payload);
          } catch {
            return;
          }
        }
        if (activeId.current !== id) return;
        setPos({ left, top });
        setData(payload);
      }, 280);
    };

    const onOut = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("a[href]")) {
        if (showTimer.current) {
          clearTimeout(showTimer.current);
          showTimer.current = null;
        }
        scheduleHide();
      }
    };

    document.addEventListener("mouseover", onOver, true);
    document.addEventListener("mouseout", onOut, true);
    return () => {
      clearTimers();
      document.removeEventListener("mouseover", onOver, true);
      document.removeEventListener("mouseout", onOut, true);
    };
  }, []);

  if (!data || !pos || typeof document === "undefined") return null;

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: hover bridge keeps preview popover open while moving mouse inside
    <div
      data-testid="page-preview-popover"
      onMouseEnter={() => {
        hoveredCard.current = true;
      }}
      onMouseLeave={() => {
        hoveredCard.current = false;
        activeId.current = null;
        setData(null);
        setPos(null);
      }}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="fixed z-[1100] w-76 overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-2xl"
    >
      {data.thumbnailUrl && (
        <div className="h-28 border-b border-stone-100 bg-stone-50 p-2">
          {/* biome-ignore lint/performance/noImgElement: private permission-checked board thumbnail */}
          <img
            src={data.thumbnailUrl}
            alt=""
            className="board-thumb h-full w-full object-contain"
          />
        </div>
      )}
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2">
          {data.kind === "doc" ? (
            <FileText className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
          ) : (
            <LayoutDashboard className="h-4 w-4 shrink-0 text-brand" aria-hidden />
          )}
          <span dir="auto" className="truncate text-sm font-semibold text-stone-900">
            {data.title}
          </span>
        </div>
        {(data.status || data.tags.length > 0) && (
          <div className="flex flex-wrap gap-1 text-[10px]">
            {data.status && (
              <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-medium text-stone-700 capitalize">
                {data.status}
              </span>
            )}
            {data.tags.slice(0, 3).map((t) => (
              <span key={t} className="rounded bg-brand-soft px-1.5 py-0.5 text-brand-strong">
                #{t}
              </span>
            ))}
          </div>
        )}
        {data.kind === "doc" ? (
          <p dir="auto" className="line-clamp-3 text-xs leading-relaxed text-stone-600">
            {data.excerpt || "Empty document."}
          </p>
        ) : (
          <p className="text-xs text-stone-500">
            {data.elementCount} {data.elementCount === 1 ? "element" : "elements"} on canvas
          </p>
        )}
        <div className="flex items-center gap-2 border-t border-stone-100 pt-2 text-[11px]">
          <Link
            href={data.url}
            onClick={() => {
              setData(null);
              setPos(null);
            }}
            className="font-medium text-brand hover:underline"
          >
            Open {data.kind}
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
