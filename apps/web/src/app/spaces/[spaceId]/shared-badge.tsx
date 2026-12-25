"use client";
// Compact shared-with-people indicator with hover/focus tooltip listing exact principals & roles.
import { Globe, Link2, Users } from "lucide-react";
import { initials } from "../../ui.tsx";

export type ShareEntry = {
  id: string;
  kind: "user" | "group" | "company" | "link";
  label: string;
  role: string;
};

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  editor: "Can edit",
  commenter: "Can comment",
  viewer: "Can view",
};

export function SharedWithBadge({ entries }: { entries: ShareEntry[] }) {
  if (!entries.length) return null;
  const shown = entries.slice(0, 3);
  const extra = entries.length - shown.length;

  return (
    <div
      className="group/share relative z-10 inline-flex shrink-0 items-center"
      data-testid="shared-with-badge"
    >
      <button
        type="button"
        aria-label={`Shared with ${entries.length} ${entries.length === 1 ? "recipient" : "recipients"}`}
        className="inline-flex cursor-default items-center -space-x-1.5 rounded-full py-0.5 pe-0.5 focus-visible:outline-2 focus-visible:outline-brand"
      >
        {shown.map((e) => (
          <span
            key={e.id}
            className="flex h-5 w-5 items-center justify-center rounded-full border border-surface bg-brand-soft text-[9px] font-semibold text-brand-strong"
          >
            {e.kind === "user" ? (
              initials(e.label)
            ) : e.kind === "group" ? (
              <Users className="h-2.5 w-2.5" aria-hidden />
            ) : e.kind === "link" ? (
              <Link2 className="h-2.5 w-2.5" aria-hidden />
            ) : (
              <Globe className="h-2.5 w-2.5" aria-hidden />
            )}
          </span>
        ))}
        {extra > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full border border-surface bg-stone-200 px-1 text-[9px] font-semibold text-stone-700">
            +{extra}
          </span>
        )}
      </button>

      {/* Hover / focus tooltip */}
      <div
        role="tooltip"
        className="pointer-events-none invisible absolute end-0 bottom-full z-50 mb-1.5 w-56 rounded-lg border border-stone-200 bg-surface p-2 text-xs opacity-0 shadow-md transition-opacity duration-150 group-focus-within/share:visible group-focus-within/share:opacity-100 group-hover/share:visible group-hover/share:opacity-100"
      >
        <div className="mb-1 text-[11px] font-semibold text-stone-500">Shared with</div>
        <ul className="space-y-1">
          {entries.slice(0, 8).map((e) => (
            <li key={`tip-${e.id}`} className="flex items-center justify-between gap-2 text-[11px]">
              <span dir="auto" className="truncate font-medium text-stone-800">
                {e.label}
              </span>
              <span className="shrink-0 text-stone-500">{ROLE_LABEL[e.role] ?? e.role}</span>
            </li>
          ))}
          {entries.length > 8 && (
            <li className="text-[11px] text-stone-400">+{entries.length - 8} more…</li>
          )}
        </ul>
      </div>
    </div>
  );
}
