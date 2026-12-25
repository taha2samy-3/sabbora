"use client";
// Clean Template Gallery Modal with Board Templates and Doc Templates tabs.
// Supports launching any built-in/custom template and deleting custom space templates.
import { FileText, LayoutTemplate, Loader2, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { DOC_TEMPLATES } from "../../../lib/doc-templates.ts";
import { button, cx } from "../../ui.tsx";
import type { BoardTemplateMeta } from "./new-item-menu.tsx";

export function TemplatesModal({
  spaceId,
  folderId,
  boardTemplates,
  onClose,
}: {
  spaceId: string;
  folderId: string | null;
  boardTemplates: BoardTemplateMeta[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"board" | "doc">("board");
  const [customDeleted, setCustomDeleted] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const applyBoardTemplate = async (tplId: string) => {
    if (busy) return;
    setBusy(`board:${tplId}`);
    setError(null);
    try {
      const res = await fetch("/api/scenes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spaceId, collectionId: folderId, templateId: tplId }),
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = (await res.json()) as { id: string };
      onClose();
      router.push(`/s/${data.id}`);
    } catch {
      setError("Could not create board from template.");
      setBusy(null);
    }
  };

  const applyDocTemplate = async (tplId: string) => {
    if (busy) return;
    setBusy(`doc:${tplId}`);
    setError(null);
    try {
      const res = await fetch("/api/docs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spaceId, collectionId: folderId, template: tplId }),
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = (await res.json()) as { id: string };
      onClose();
      router.push(`/d/${data.id}`);
    } catch {
      setError("Could not create doc from template.");
      setBusy(null);
    }
  };

  const deleteCustom = async (tplId: string) => {
    if (busy) return;
    setBusy(`del:${tplId}`);
    setError(null);
    try {
      const res = await fetch(`/api/templates/${tplId}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      setCustomDeleted((prev) => new Set(prev).add(tplId));
      router.refresh();
    } catch {
      setError("Could not delete template.");
    } finally {
      setBusy(null);
    }
  };

  const visibleBoards = boardTemplates.filter((t) => !customDeleted.has(t.id));

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close templates"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/40 backdrop-blur-[1px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create from template"
        data-testid="templates-modal"
        className="relative z-10 flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-stone-900">Create from template</h2>
            <p className="text-xs text-stone-500">
              Start with a diagram layout or a structured Markdown document.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-900"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-stone-100 px-5 py-2.5">
          <button
            type="button"
            data-testid="templates-tab-board"
            aria-pressed={tab === "board"}
            onClick={() => setTab("board")}
            className={cx(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              tab === "board"
                ? "bg-brand-soft text-brand-strong"
                : "text-stone-600 hover:bg-stone-100",
            )}
          >
            <LayoutTemplate className="h-3.5 w-3.5" aria-hidden />
            Board templates ({visibleBoards.length})
          </button>
          <button
            type="button"
            data-testid="templates-tab-doc"
            aria-pressed={tab === "doc"}
            onClick={() => setTab("doc")}
            className={cx(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              tab === "doc"
                ? "bg-brand-soft text-brand-strong"
                : "text-stone-600 hover:bg-stone-100",
            )}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden />
            Doc templates ({DOC_TEMPLATES.filter((d) => d.id !== "blank").length})
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {error && (
            <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
          {tab === "board" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {visibleBoards.map((tpl) => {
                const isThis = busy === `board:${tpl.id}`;
                return (
                  <div
                    key={tpl.id}
                    className="flex flex-col gap-2 rounded-xl border border-stone-200 bg-surface p-3.5 transition-colors hover:border-brand/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
                          <LayoutTemplate className="h-4 w-4" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-stone-900">
                              {tpl.name}
                            </span>
                            {tpl.custom && (
                              <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand-strong">
                                Custom
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      {tpl.custom && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void deleteCustom(tpl.id)}
                          aria-label={`Delete ${tpl.name}`}
                          className="cursor-pointer rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-stone-500">{tpl.description}</p>
                    <button
                      type="button"
                      disabled={busy !== null}
                      data-testid={`board-template-${tpl.id}`}
                      onClick={() => void applyBoardTemplate(tpl.id)}
                      className={button("secondary", "sm", "mt-auto w-full")}
                    >
                      {isThis && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      {isThis ? "Creating…" : "Use template"}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {DOC_TEMPLATES.filter((t) => t.id !== "blank").map((tpl) => {
                const isThis = busy === `doc:${tpl.id}`;
                return (
                  <div
                    key={tpl.id}
                    className="flex flex-col gap-2 rounded-xl border border-stone-200 bg-surface p-3.5 transition-colors hover:border-brand/40"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                        <FileText className="h-4 w-4" aria-hidden />
                      </span>
                      <span className="truncate text-sm font-medium text-stone-900">
                        {tpl.name}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-stone-500">{tpl.description}</p>
                    <button
                      type="button"
                      disabled={busy !== null}
                      data-testid={`template-${tpl.id}`}
                      onClick={() => void applyDocTemplate(tpl.id)}
                      className={button("secondary", "sm", "mt-auto w-full")}
                    >
                      {isThis && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      {isThis ? "Creating…" : "Use template"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="border-t border-stone-100 px-5 py-2.5 text-[11px] text-stone-500">
          Tip: open any board card’s <span className="font-semibold">⋯</span> menu and pick{" "}
          <span className="font-semibold">Save as template</span> to reuse it here.
        </div>
      </div>
    </div>,
    document.body,
  );
}
