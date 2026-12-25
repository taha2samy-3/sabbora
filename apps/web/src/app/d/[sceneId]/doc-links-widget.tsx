"use client";
// Compact Backlinks, Outgoing Links & Broken Links widget inside DocEditor's right sidebar.
import { AlertTriangle, ArrowDownLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

type LinkPayload = {
  backlinks: { from_board_id: string; from_board_title: string; url: string }[];
  outgoing: { to_board_id: string; to_board_title: string; url: string }[];
  broken?: { target_id: string }[];
};

export function DocLinksWidget({ sceneId }: { sceneId: string }) {
  const [data, setData] = useState<LinkPayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/scenes/${sceneId}/links`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: LinkPayload | null) => {
        if (!cancelled && d) setData(d);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sceneId]);

  if (!data) return null;
  const broken = data.broken ?? [];
  if (!data.backlinks.length && !data.outgoing.length && !broken.length) return null;

  return (
    <div
      data-preview-root
      data-testid="doc-links-widget"
      className="mt-4 space-y-3 border-t border-stone-200 pt-3 text-xs"
    >
      {data.backlinks.length > 0 && (
        <div>
          <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-stone-400 uppercase">
            <ArrowDownLeft className="h-3 w-3" aria-hidden />
            Backlinks ({data.backlinks.length})
          </p>
          <ul className="space-y-1">
            {data.backlinks.slice(0, 8).map((b) => (
              <li key={b.from_board_id + b.url}>
                <Link
                  href={b.url}
                  dir="auto"
                  className="block truncate rounded px-1.5 py-1 text-stone-700 hover:bg-stone-100 hover:text-stone-900"
                >
                  {b.from_board_title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.outgoing.length > 0 && (
        <div>
          <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-stone-400 uppercase">
            <ArrowUpRight className="h-3 w-3" aria-hidden />
            Outgoing ({data.outgoing.length})
          </p>
          <ul className="space-y-1">
            {data.outgoing.slice(0, 8).map((o) => (
              <li key={o.to_board_id + o.url}>
                <Link
                  href={o.url}
                  dir="auto"
                  className="block truncate rounded px-1.5 py-1 text-stone-700 hover:bg-stone-100 hover:text-stone-900"
                >
                  {o.to_board_title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {broken.length > 0 && (
        <div data-testid="broken-links-warning">
          <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-red-600 uppercase">
            <AlertTriangle className="h-3 w-3" aria-hidden />
            Broken links ({broken.length})
          </p>
          <ul className="space-y-1">
            {broken.map((br) => (
              <li
                key={br.target_id}
                className="truncate rounded bg-red-50 px-1.5 py-1 font-mono text-[10px] text-red-700"
              >
                {br.target_id}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
