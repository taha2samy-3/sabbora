"use client";
// Unified split-button `[ + New board | ▾ ]` replacing 4 cluttered toolbar buttons.
// Shows immediate inline loading feedback and prevents duplicate double-click creation.
import { ChevronDown, FileText, Folder, LayoutTemplate, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DOC_TEMPLATES } from "../../../lib/doc-templates.ts";
import { button, cx, inputClass } from "../../ui.tsx";
import { createFolder } from "../actions.ts";

export type BoardTemplateMeta = {
  id: string;
  name: string;
  description: string;
  custom?: boolean;
};

export function NewItemMenu({
  spaceId,
  folderId,
  boardTemplates = [],
}: {
  spaceId: string;
  folderId: string | null;
  boardTemplates?: BoardTemplateMeta[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [folderMode, setFolderMode] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setFolderMode(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setFolderMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const createBoardFast = async (templateId?: string) => {
    if (busy) return;
    setBusy(templateId ? `board:${templateId}` : "board");
    setError(null);
    try {
      const res = await fetch("/api/scenes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          spaceId,
          collectionId: folderId,
          ...(templateId ? { templateId } : {}),
        }),
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = (await res.json()) as { id: string };
      router.push(`/s/${data.id}`);
    } catch {
      setError("Could not create board. Try again.");
      setBusy(null);
    }
  };

  const createDocFast = async (templateId: string) => {
    if (busy) return;
    setBusy(`doc:${templateId}`);
    setError(null);
    try {
      const res = await fetch("/api/docs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spaceId, collectionId: folderId, template: templateId }),
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = (await res.json()) as { id: string };
      router.push(`/d/${data.id}`);
    } catch {
      setError("Could not create document. Try again.");
      setBusy(null);
    }
  };

  const submitFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = folderName.trim();
    if (!trimmed || busy) return;
    setBusy("folder");
    setError(null);
    try {
      const fd = new FormData();
      fd.set("spaceId", spaceId);
      fd.set("parentId", folderId ?? "");
      fd.set("name", trimmed);
      await createFolder(fd);
      setFolderName("");
      setFolderMode(false);
      setOpen(false);
      router.refresh();
    } catch {
      setError("Could not create folder.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={wrapRef} className="relative inline-flex">
      <div className="inline-flex overflow-hidden rounded-lg shadow-xs">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void createBoardFast()}
          className={cx(
            button("primary"),
            "rounded-e-none border-e border-white/20 px-3.5 disabled:opacity-75",
          )}
        >
          {busy === "board" ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Plus className="h-4 w-4" aria-hidden />
          )}
          {busy === "board" ? "Creating…" : "New board"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          data-testid="templates-menu"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="More creation options"
          onClick={() => {
            setOpen((v) => !v);
            setFolderMode(false);
            setError(null);
          }}
          className={cx(button("primary"), "rounded-s-none px-2 disabled:opacity-75")}
        >
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {open && (
        <div
          role="menu"
          data-testid="new-item-dropdown"
          className="absolute end-0 top-full z-40 mt-1.5 max-h-[75vh] w-80 overflow-y-auto rounded-xl border border-stone-200 bg-surface p-1.5 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="new-doc-button"
            disabled={busy !== null}
            onClick={() => void createDocFast("blank")}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm text-stone-800 hover:bg-stone-100 disabled:opacity-60"
          >
            {busy === "doc:blank" ? (
              <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden />
            ) : (
              <FileText className="h-4 w-4 text-stone-500" aria-hidden />
            )}
            <span className="font-medium">
              {busy === "doc:blank" ? "Creating doc…" : "Blank doc"}
            </span>
          </button>

          {folderMode ? (
            <form onSubmit={(e) => void submitFolder(e)} className="flex gap-1.5 px-2 py-2">
              <input
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="Folder name"
                aria-label="Folder name"
                maxLength={200}
                required
                // biome-ignore lint/a11y/noAutofocus: explicit inline create action opened by click
                autoFocus
                className={cx(inputClass, "h-8 text-xs")}
              />
              <button
                type="submit"
                disabled={busy !== null}
                className={button("primary", "sm", "h-8 px-2.5")}
              >
                {busy === "folder" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  "Create"
                )}
              </button>
            </form>
          ) : (
            <button
              type="button"
              role="menuitem"
              disabled={busy !== null}
              onClick={() => setFolderMode(true)}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm text-stone-800 hover:bg-stone-100"
            >
              <Folder className="h-4 w-4 text-amber-600" aria-hidden />
              <span className="font-medium">New folder</span>
            </button>
          )}

          {boardTemplates.length > 0 && (
            <>
              <div className="my-1.5 h-px bg-stone-100" />
              <div className="px-2.5 py-1 text-[11px] font-medium text-stone-400">
                Board templates
              </div>
              {boardTemplates.map((tpl) => {
                const isThis = busy === `board:${tpl.id}`;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    role="menuitem"
                    data-testid={`board-template-${tpl.id}`}
                    disabled={busy !== null}
                    onClick={() => void createBoardFast(tpl.id)}
                    className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-start hover:bg-stone-100 disabled:opacity-60"
                  >
                    {isThis ? (
                      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-brand" />
                    ) : (
                      <LayoutTemplate
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand"
                        aria-hidden
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-stone-900">
                        <span className="truncate">
                          {isThis ? `Creating ${tpl.name}…` : tpl.name}
                        </span>
                        {tpl.custom && (
                          <span className="shrink-0 rounded bg-brand-soft px-1 py-0.5 text-[10px] text-brand-strong">
                            Custom
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[11px] text-stone-500">
                        {tpl.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </>
          )}

          <div className="my-1.5 h-px bg-stone-100" />
          <div className="px-2.5 py-1 text-[11px] font-medium text-stone-400">Doc templates</div>
          {DOC_TEMPLATES.filter((t) => t.id !== "blank").map((tpl) => {
            const isThis = busy === `doc:${tpl.id}`;
            return (
              <button
                key={tpl.id}
                type="button"
                role="menuitem"
                data-testid={`template-${tpl.id}`}
                disabled={busy !== null}
                onClick={() => void createDocFast(tpl.id)}
                className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-start hover:bg-stone-100 disabled:opacity-60"
              >
                {isThis ? (
                  <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-brand" />
                ) : (
                  <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
                )}
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-stone-900">
                    {isThis ? `Creating ${tpl.name}…` : tpl.name}
                  </span>
                  <span className="block truncate text-[11px] text-stone-500">
                    {tpl.description}
                  </span>
                </span>
              </button>
            );
          })}
          {error && <p className="px-2.5 py-1.5 text-xs text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
