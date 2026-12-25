"use client";
// Clean split-button `[ + New board | ▾ ]`: 1-click board creation + 3-item dropdown
// (New doc, New folder, From template…) opening the dedicated TemplatesModal gallery.
import {
  CalendarDays,
  ChevronDown,
  FileText,
  Folder,
  LayoutTemplate,
  Loader2,
  Plus,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { button, cx, inputClass } from "../../ui.tsx";
import { createFolder } from "../actions.ts";
import { TemplatesModal } from "./templates-modal.tsx";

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
  const [modalOpen, setModalOpen] = useState(false);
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

  const createBoardFast = async () => {
    if (busy) return;
    setBusy("board");
    setError(null);
    try {
      const res = await fetch("/api/scenes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spaceId, collectionId: folderId }),
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = (await res.json()) as { id: string };
      router.push(`/s/${data.id}`);
    } catch {
      setError("Could not create board. Try again.");
      setBusy(null);
    }
  };

  const createDocFast = async () => {
    if (busy) return;
    setBusy("doc");
    setError(null);
    try {
      const res = await fetch("/api/docs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spaceId, collectionId: folderId, template: "blank" }),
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
    <>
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
            className="absolute end-0 top-full z-40 mt-1.5 w-60 overflow-hidden rounded-xl border border-stone-200 bg-surface p-1.5 shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              data-testid="new-doc-button"
              disabled={busy !== null}
              onClick={() => void createDocFast()}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm text-stone-800 hover:bg-stone-100 disabled:opacity-60"
            >
              {busy === "doc" ? (
                <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden />
              ) : (
                <FileText className="h-4 w-4 text-emerald-600" aria-hidden />
              )}
              <span className="font-medium">{busy === "doc" ? "Creating doc…" : "New doc"}</span>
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

            <div className="my-1 h-px bg-stone-100" />

            <button
              type="button"
              role="menuitem"
              data-testid="open-templates-modal"
              disabled={busy !== null}
              onClick={() => {
                setOpen(false);
                setModalOpen(true);
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm text-stone-800 hover:bg-stone-100"
            >
              <LayoutTemplate className="h-4 w-4 text-brand" aria-hidden />
              <span className="font-medium">From template…</span>
            </button>

            {error && <p className="px-2.5 py-1.5 text-xs text-red-600">{error}</p>}
          </div>
        )}
      </div>

      {modalOpen && (
        <TemplatesModal
          spaceId={spaceId}
          folderId={folderId}
          boardTemplates={boardTemplates}
          onClose={() => setModalOpen(false)}
        />
      )}
    </>
  );
}

/** Visible 1-click dashboard button to open the Board & Doc Templates gallery. */
export function TemplatesButton({
  spaceId,
  folderId,
  boardTemplates = [],
}: {
  spaceId: string;
  folderId: string | null;
  boardTemplates?: BoardTemplateMeta[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid="templates-button"
        onClick={() => setOpen(true)}
        className={button("secondary", "sm", "h-9 gap-1.5 px-3")}
      >
        <LayoutTemplate className="h-4 w-4 text-brand" aria-hidden />
        Templates
      </button>
      {open && (
        <TemplatesModal
          spaceId={spaceId}
          folderId={folderId}
          boardTemplates={boardTemplates}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Visible 1-click dashboard button to open or create today's Daily Note. */
export function DailyNoteButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const openDaily = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const d = new Date();
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const res = await fetch("/api/docs/daily", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date }),
      });
      if (res.ok) {
        const data = (await res.json()) as { id: string };
        router.push(`/d/${data.id}`);
        return;
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      data-testid="daily-note-button"
      disabled={busy}
      onClick={() => void openDaily()}
      className={button("ghost", "sm", "h-9 gap-1.5 px-2.5")}
      title="Open or create today's Daily Note (Daily/YYYY-MM-DD)"
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      ) : (
        <CalendarDays className="h-4 w-4 text-stone-500" aria-hidden />
      )}
      Daily
    </button>
  );
}
