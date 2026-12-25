"use client";
// Board version history sidebar tab (uses existing scene_versions table & checkpoint ops).
import { BookmarkPlus, History, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { VersionDiffSummary } from "../../../../lib/version-diff.ts";
import { Badge, button, inputClass } from "../../../ui.tsx";

type VersionItem = {
  id: string;
  label: string;
  source: "manual" | "auto" | "ai";
  element_count: number;
  created_at: string;
};

type VersionPreview = VersionItem & { diff: VersionDiffSummary };

type Props = {
  sceneId: string;
  canEdit: boolean;
  open: boolean;
  host: HTMLElement | null;
};

const SOURCE_BADGE: Record<
  VersionItem["source"],
  { label: string; tone: "brand" | "amber" | "neutral" }
> = {
  manual: { label: "Manual", tone: "brand" },
  ai: { label: "AI", tone: "amber" },
  auto: { label: "Safety backup", tone: "neutral" },
};

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function HistoryPanel({ sceneId, canEdit, open, host }: Props) {
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [label, setLabel] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<VersionPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/scenes/${sceneId}/versions`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Failed to load versions (${res.status})`);
      const data = (await res.json()) as { versions: VersionItem[] };
      setVersions(data.versions ?? []);
    } catch (e) {
      setMessage({ tone: "err", text: e instanceof Error ? e.message : "Failed to load history" });
    } finally {
      setLoading(false);
    }
  }, [sceneId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const selectVersion = useCallback(
    async (id: string) => {
      if (selectedId === id) {
        setSelectedId(null);
        setPreview(null);
        return;
      }
      setSelectedId(id);
      setPreview(null);
      setPreviewLoading(true);
      try {
        const res = await fetch(`/api/scenes/${sceneId}/versions/${id}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`Preview failed (${res.status})`);
        setPreview((await res.json()) as VersionPreview);
      } catch (e) {
        setMessage({ tone: "err", text: e instanceof Error ? e.message : "Preview failed" });
      } finally {
        setPreviewLoading(false);
      }
    },
    [sceneId, selectedId],
  );

  const createCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/scenes/${sceneId}/versions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: trimmed }),
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      setLabel("");
      setMessage({ tone: "ok", text: "Checkpoint saved." });
      await load();
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Could not save" });
    } finally {
      setSaving(false);
    }
  };

  const restore = async (id: string, name: string) => {
    if (
      !window.confirm(
        `Restore board to "${name}"? A safety backup of the current board will be created first.`,
      )
    ) {
      return;
    }
    setRestoring(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/scenes/${sceneId}/versions/${id}`, { method: "POST" });
      if (!res.ok) throw new Error(`Restore failed (${res.status})`);
      setSelectedId(null);
      setPreview(null);
      setMessage({ tone: "ok", text: `Restored to "${name}".` });
      await load();
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Restore failed" });
    } finally {
      setRestoring(false);
    }
  };

  if (!open || !host) return null;

  return createPortal(
    <div
      className="flex h-full min-h-0 flex-col gap-3 p-3 text-sm text-stone-800"
      data-testid="history-panel"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold">
          <History className="h-4 w-4 text-stone-500" aria-hidden />
          Version history
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className={button("ghost", "sm")}
          aria-label="Refresh history"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </div>

      {canEdit && (
        <form onSubmit={(e) => void createCheckpoint(e)} className="flex gap-2">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={200}
            placeholder="Checkpoint name…"
            aria-label="Checkpoint name"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={saving || !label.trim()}
            className={button("primary", "sm", "h-9 shrink-0")}
            title="Save checkpoint"
          >
            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
            Save
          </button>
        </form>
      )}

      {message && (
        <p
          role={message.tone === "err" ? "alert" : "status"}
          className={`rounded-lg px-2.5 py-1.5 text-xs ${
            message.tone === "err" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"
          }`}
        >
          {message.text}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && versions.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-xs text-stone-500">
            <Loader2 className="me-2 h-3.5 w-3.5 animate-spin" aria-hidden />
            Loading checkpoints…
          </div>
        ) : versions.length === 0 ? (
          <p className="py-8 text-center text-xs text-stone-500">
            No checkpoints yet. Save one before a big change or restore.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {versions.map((v) => {
              const meta = SOURCE_BADGE[v.source] ?? SOURCE_BADGE.manual;
              const expanded = selectedId === v.id;
              return (
                <li
                  key={v.id}
                  className="overflow-hidden rounded-lg border border-stone-200 bg-surface"
                >
                  <button
                    type="button"
                    onClick={() => void selectVersion(v.id)}
                    aria-expanded={expanded}
                    className="flex w-full cursor-pointer flex-col gap-1 px-3 py-2 text-start hover:bg-stone-50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span dir="auto" className="truncate text-xs font-medium text-stone-900">
                        {v.label}
                      </span>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                    </div>
                    <div className="text-[11px] text-stone-500">
                      {formatDate(v.created_at)} · {v.element_count} item
                      {v.element_count === 1 ? "" : "s"}
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-stone-100 bg-stone-50/70 px-3 py-2 text-xs">
                      {previewLoading || !preview ? (
                        <div className="flex items-center gap-1.5 text-stone-500">
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                          Computing diff…
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap gap-2 text-[11px]">
                            <span className="text-red-700">
                              -{preview.diff.addedSince} added since
                            </span>
                            <span className="text-emerald-700">
                              +{preview.diff.removedSince} restored
                            </span>
                            <span className="text-amber-700">~{preview.diff.modified} changed</span>
                            <span className="text-stone-500">{preview.diff.unchanged} same</span>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              disabled={restoring}
                              onClick={() => void restore(v.id, v.label)}
                              className={button("primary", "sm", "w-full")}
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                              {restoring ? "Restoring…" : "Restore this version"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>,
    host,
  );
}
