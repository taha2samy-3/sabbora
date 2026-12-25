"use client";
// Obsidian Bases-style folder view switcher (Grid | Book | Table | Cards | Kanban) over scenes.properties.
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Columns3,
  FileText,
  Kanban,
  LayoutDashboard,
  LayoutGrid,
  Table2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, button, cx, selectSmClass } from "../../ui.tsx";

import { SharedWithBadge, type ShareEntry } from "./shared-badge.tsx";

export type BaseItem = {
  id: string;
  kind: "board" | "doc";
  title: string;
  sortOrder: number;
  properties: Record<string, unknown>;
  updatedAt: string;
  thumbnailKey: string | null;
  version: number;
  sharedWith?: ShareEntry[];
};

export type ViewMode = "grid" | "book" | "table" | "cards" | "kanban";

const KANBAN_COLS = [
  { key: "", label: "No status" },
  { key: "draft", label: "Draft" },
  { key: "in-review", label: "In Review" },
  { key: "accepted", label: "Accepted" },
  { key: "deprecated", label: "Deprecated" },
];

const STATUS_TONE = (s: string | null): "brand" | "amber" | "neutral" =>
  s === "accepted" ? "brand" : s === "in-review" || s === "deprecated" ? "amber" : "neutral";

const statusOf = (item: BaseItem) =>
  typeof item.properties?.status === "string" && item.properties.status
    ? item.properties.status
    : "";

const tagsOf = (item: BaseItem) =>
  Array.isArray(item.properties?.tags) ? item.properties.tags.map(String) : [];

export function BasesViewSwitcher({
  spaceId,
  folderId,
  current,
  editable,
}: {
  spaceId: string;
  folderId: string | null;
  current: ViewMode;
  editable: boolean;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  const pick = async (mode: ViewMode) => {
    if (folderId && editable) {
      setSaving(true);
      await fetch(`/api/spaces/${spaceId}/folders/${folderId}/view`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ viewMode: mode }),
      }).catch(() => {});
      setSaving(false);
    }
    const qs = new URLSearchParams();
    if (folderId) qs.set("folder", folderId);
    qs.set("view", mode);
    router.push(`/spaces/${spaceId}?${qs.toString()}`);
  };

  const modes: { id: ViewMode; label: string; Icon: typeof LayoutGrid }[] = [
    { id: "grid", label: "Grid", Icon: LayoutGrid },
    { id: "table", label: "Table", Icon: Table2 },
    { id: "cards", label: "Cards", Icon: Columns3 },
    { id: "kanban", label: "Kanban", Icon: Kanban },
    ...(folderId ? [{ id: "book" as const, label: "Book", Icon: BookOpen }] : []),
  ];

  return (
    <div
      className="flex flex-wrap items-center gap-1 rounded-lg border border-stone-200 bg-surface p-0.5"
      data-testid="bases-view-switcher"
    >
      {modes.map((m) => (
        <button
          key={m.id}
          type="button"
          disabled={saving}
          aria-pressed={current === m.id}
          onClick={() => void pick(m.id)}
          className={cx(
            "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
            current === m.id
              ? "bg-brand-soft text-brand-strong"
              : "text-stone-600 hover:bg-stone-100",
          )}
        >
          <m.Icon className="h-3.5 w-3.5" aria-hidden />
          {m.label}
        </button>
      ))}
    </div>
  );
}

export function BasesViewBody({
  mode,
  items,
  editable,
  folderId,
}: {
  mode: Exclude<ViewMode, "grid">;
  items: BaseItem[];
  editable: boolean;
  folderId: string | null;
}) {
  const router = useRouter();
  const [local, setLocal] = useState(items);
  const [dragId, setDragId] = useState<string | null>(null);

  const patchMeta = async (
    id: string,
    body: { sortOrder?: number; properties?: Record<string, unknown> },
  ) => {
    const res = await fetch(`/api/scenes/${id}/meta`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) router.refresh();
  };

  const setStatus = async (id: string, nextStatus: string) => {
    setLocal((prev) =>
      prev.map((it) =>
        it.id === id
          ? { ...it, properties: { ...it.properties, status: nextStatus || undefined } }
          : it,
      ),
    );
    await patchMeta(id, { properties: { status: nextStatus || null } });
  };

  const moveOrder = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= local.length) return;
    const copy = [...local];
    const [item] = copy.splice(index, 1);
    if (!item) return;
    copy.splice(target, 0, item);
    setLocal(copy);
    await Promise.all(copy.map((c, idx) => patchMeta(c.id, { sortOrder: idx })));
  };

  const hrefOf = (it: BaseItem) => (it.kind === "doc" ? `/d/${it.id}` : `/s/${it.id}`);

  if (mode === "table") {
    return (
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-surface">
        <table className="w-full text-start text-sm" data-testid="bases-table">
          <thead className="border-b border-stone-200 bg-stone-50 text-xs font-semibold text-stone-500 uppercase">
            <tr>
              <th className="px-4 py-2.5 text-start">Title</th>
              <th className="px-4 py-2.5 text-start">Type</th>
              <th className="px-4 py-2.5 text-start">Status</th>
              <th className="px-4 py-2.5 text-start">Service</th>
              <th className="px-4 py-2.5 text-start">Tags</th>
              <th className="px-4 py-2.5 text-start">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {local.map((it) => (
              <tr key={it.id} className="hover:bg-stone-50/70">
                <td className="px-4 py-2.5 font-medium">
                  <Link href={hrefOf(it)} dir="auto" className="text-stone-900 hover:text-brand">
                    {it.title}
                  </Link>
                </td>
                <td className="px-4 py-2.5">
                  <Badge tone={it.kind === "doc" ? "brand" : "neutral"}>{it.kind}</Badge>
                </td>
                <td className="px-4 py-2.5">
                  {editable ? (
                    <select
                      aria-label={`Status for ${it.title}`}
                      value={statusOf(it)}
                      onChange={(e) => void setStatus(it.id, e.target.value)}
                      className={cx(selectSmClass, "border-stone-200 bg-surface")}
                    >
                      {KANBAN_COLS.map((c) => (
                        <option key={c.key || "none"} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  ) : statusOf(it) ? (
                    <Badge tone={STATUS_TONE(statusOf(it))}>{statusOf(it)}</Badge>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5 text-xs text-stone-600">
                  {typeof it.properties?.service === "string" ? it.properties.service : "—"}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {tagsOf(it).map((t) => (
                      <Badge key={t}>#{t}</Badge>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-xs text-stone-500">
                  {new Date(it.updatedAt).toLocaleDateString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (mode === "cards") {
    return (
      <div
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        data-testid="bases-cards"
      >
        {local.map((it) => (
          <div
            key={it.id}
            className="relative flex flex-col gap-3 rounded-xl border border-stone-200 bg-surface p-4 shadow-xs transition hover:border-brand/40 hover:shadow-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {it.kind === "doc" ? (
                  <FileText className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                ) : (
                  <LayoutDashboard className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                )}
                <h3 dir="auto" className="truncate font-semibold text-stone-900">
                  <Link href={hrefOf(it)} className="after:absolute after:inset-0">
                    {it.title}
                  </Link>
                </h3>
              </div>
              {statusOf(it) && <Badge tone={STATUS_TONE(statusOf(it))}>{statusOf(it)}</Badge>}
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {typeof it.properties?.service === "string" && it.properties.service && (
                <Badge tone="neutral">{it.properties.service}</Badge>
              )}
              {tagsOf(it).map((t) => (
                <Badge key={t}>#{t}</Badge>
              ))}
            </div>
            <div className="mt-auto flex items-center justify-between gap-2 text-xs text-stone-400">
              <span>Updated {new Date(it.updatedAt).toLocaleDateString()}</span>
              <SharedWithBadge entries={it.sharedWith ?? []} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (mode === "kanban") {
    return (
      <div
        className="grid grid-cols-1 gap-3 pb-4 sm:grid-cols-2 lg:grid-cols-5"
        data-testid="bases-kanban"
      >
        {KANBAN_COLS.map((col) => {
          const cards = local.filter((it) => statusOf(it) === col.key);
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: HTML5 drag-and-drop Kanban column
            <div
              key={col.key || "none"}
              onDragOver={(e) => {
                if (editable) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (editable && dragId) void setStatus(dragId, col.key);
                setDragId(null);
              }}
              className="flex min-w-0 flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50/80 p-3"
            >
              <div className="flex items-center justify-between px-1 text-xs font-semibold text-stone-700">
                <span>{col.label}</span>
                <span className="rounded-full bg-stone-200 px-1.5 py-0.5 text-[10px]">
                  {cards.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {cards.map((it) => (
                  // biome-ignore lint/a11y/noStaticElementInteractions: HTML5 draggable Kanban card; keyboard users edit status in Table view
                  <div
                    key={it.id}
                    draggable={editable}
                    onDragStart={() => setDragId(it.id)}
                    className="rounded-lg border border-stone-200 bg-surface p-3 shadow-xs"
                  >
                    <Link
                      href={hrefOf(it)}
                      dir="auto"
                      className="block truncate text-sm font-medium text-stone-900 hover:text-brand"
                    >
                      {it.title}
                    </Link>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      <Badge tone={it.kind === "doc" ? "brand" : "neutral"}>{it.kind}</Badge>
                      {tagsOf(it)
                        .slice(0, 2)
                        .map((t) => (
                          <Badge key={t}>#{t}</Badge>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Book Mode ordered chapter list + launcher
  return (
    <div className="flex flex-col gap-4" data-testid="bases-book">
      {folderId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-surface p-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">Book Mode</h2>
            <p className="text-xs text-stone-500">
              Read all Docs and Boards in order with a Table of Contents, Prev/Next navigation, and
              Arabic RTL PDF print view.
            </p>
          </div>
          <div className="flex gap-2">
            <a href={`/api/books/${folderId}/export`} className={button("secondary", "sm")}>
              Export .md
            </a>
            <Link href={`/books/${folderId}/print`} className={button("secondary", "sm")}>
              Print / PDF
            </Link>
            <Link href={`/books/${folderId}`} className={button("primary", "sm")}>
              <BookOpen className="h-3.5 w-3.5" aria-hidden />
              Open Book View
            </Link>
          </div>
        </div>
      )}
      <ol className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-surface">
        {local.map((it, idx) => (
          <li key={it.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            <span className="w-6 text-center text-xs font-semibold text-stone-400">{idx + 1}</span>
            {it.kind === "doc" ? (
              <FileText className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            ) : (
              <LayoutDashboard className="h-4 w-4 shrink-0 text-brand" aria-hidden />
            )}
            <Link
              href={folderId ? `/books/${folderId}?ch=${it.id}` : hrefOf(it)}
              dir="auto"
              className="min-w-0 flex-1 truncate font-medium text-stone-900 hover:text-brand"
            >
              {it.title}
            </Link>
            {editable && (
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => void moveOrder(idx, -1)}
                  className={button("ghost", "sm", "h-7 w-7 p-0")}
                  aria-label="Move chapter up"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={idx === local.length - 1}
                  onClick={() => void moveOrder(idx, 1)}
                  className={button("ghost", "sm", "h-7 w-7 p-0")}
                  aria-label="Move chapter down"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
