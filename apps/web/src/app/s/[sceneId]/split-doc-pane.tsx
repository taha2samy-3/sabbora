"use client";
// Docked Split View (Doc | Canvas) pane beside an open Excalidraw board (Phase 4A).
import { MarkdownEditor } from "@sabbora/rich-blocks/editor";
import { type Role, canEdit as roleCanEdit } from "@sabbora/shared";
import {
  BookmarkCheck,
  BookmarkPlus,
  CloudCheck,
  ExternalLink,
  Eye,
  FileCode2,
  Loader2,
  Plus,
  TriangleAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DOC_TEMPLATES } from "../../../lib/doc-templates.ts";
import { useTheme } from "../../../lib/theme.ts";
import { DocPreview } from "../../d/[sceneId]/doc-preview.tsx";
import { button, cx, inputClass, selectSmClass } from "../../ui.tsx";

type DocSummary = {
  id: string;
  title: string;
  spaceId: string;
  status: string | null;
  role: Role;
};

type LoadedDoc = {
  id: string;
  title: string;
  docMd: string;
  properties: Record<string, unknown>;
  version: number;
  role: Role;
};

export function SplitDocPane({
  boardId,
  boardTitle,
  spaceId,
  docId,
  onSelectDoc,
  onClose,
}: {
  boardId: string;
  boardTitle: string;
  spaceId: string;
  docId: string | null;
  onSelectDoc: (id: string | null) => void;
  onClose: () => void;
}) {
  const { dark } = useTheme();
  const [docs, setDocs] = useState<DocSummary[]>([]);
  const [search, setSearch] = useState("");
  const [template, setTemplate] = useState("blank");
  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [md, setMd] = useState("");
  const [view, setView] = useState<"edit" | "read">("read");
  const [status, setStatus] = useState<"saved" | "unsaved" | "saving" | "conflict" | "error">(
    "saved",
  );
  const [savedPair, setSavedPair] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [creating, setCreating] = useState(false);
  const versionRef = useRef(1);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const docRef = useRef<LoadedDoc | null>(null);
  docRef.current = doc;
  const mdRef = useRef("");
  mdRef.current = md;

  const canEditDoc = doc ? roleCanEdit(doc.role) : false;

  // Load picker list when no doc is open
  useEffect(() => {
    if (docId) return;
    let cancelled = false;
    setLoadingList(true);
    const qs = new URLSearchParams();
    if (search.trim()) qs.set("q", search.trim());
    fetch(`/api/docs?${qs.toString()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { docs: [] }))
      .then((d: { docs: DocSummary[] }) => {
        if (!cancelled) setDocs(d.docs ?? []);
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId, search]);

  // Load selected doc content
  useEffect(() => {
    if (!docId) {
      setDoc(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/docs/${docId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: LoadedDoc | null) => {
        if (cancelled || !d) return;
        setDoc(d);
        setMd(d.docMd);
        versionRef.current = d.version;
        setStatus("saved");
        setView(roleCanEdit(d.role) ? "edit" : "read");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [docId]);

  const save = useCallback(async () => {
    const cur = docRef.current;
    if (!cur || !roleCanEdit(cur.role)) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setStatus("saving");
    try {
      const res = await fetch(`/api/docs/${cur.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: cur.title,
          docMd: mdRef.current,
          properties: cur.properties,
          expectedVersion: versionRef.current,
        }),
      });
      if (res.status === 409) {
        setStatus("conflict");
        return;
      }
      if (!res.ok) throw new Error("save failed");
      const out = (await res.json()) as { version: number };
      versionRef.current = out.version;
      dirtyRef.current = false;
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }, []);

  const scheduleSave = () => {
    if (!canEditDoc) return;
    dirtyRef.current = true;
    setStatus("unsaved");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void save(), 900);
  };

  const createPairedDoc = async () => {
    setCreating(true);
    try {
      const res = await fetch("/api/docs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          spaceId,
          template,
          title: `${boardTitle} — Notes`,
        }),
      });
      if (!res.ok) return;
      const created = (await res.json()) as { id: string };
      onSelectDoc(created.id);
    } finally {
      setCreating(false);
    }
  };

  const saveWorkspace = async () => {
    if (!doc) return;
    const res = await fetch("/api/bookmarks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "workspace",
        targetId: `${boardId}:${doc.id}`,
        label: `${boardTitle} + ${doc.title}`,
        meta: { boardId, docId: doc.id, spaceId },
      }),
    });
    if (res.ok) setSavedPair(true);
  };

  return (
    <aside
      data-testid="split-doc-pane"
      aria-label="Side-by-side document"
      className="flex h-full w-[min(46vw,560px)] shrink-0 flex-col border-s border-stone-200 bg-surface text-stone-900"
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-stone-200 px-3">
        {doc ? (
          <>
            <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-semibold">
              {doc.title}
            </span>
            <span className="text-stone-400" role="status" aria-label={`Doc status: ${status}`}>
              {status === "saved" && (
                <CloudCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
              )}
              {status === "saving" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              {status === "unsaved" && (
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
              )}
              {(status === "error" || status === "conflict") && (
                <TriangleAlert className="h-3.5 w-3.5 text-red-600" aria-hidden />
              )}
            </span>
            {canEditDoc && (
              <div className="flex rounded-md border border-stone-200 p-0.5">
                <button
                  type="button"
                  aria-pressed={view === "edit"}
                  onClick={() => setView("edit")}
                  className={cx(
                    "cursor-pointer rounded px-1.5 py-0.5 text-[11px]",
                    view === "edit" ? "bg-brand-soft text-brand-strong" : "text-stone-600",
                  )}
                  title="Edit Markdown"
                >
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-pressed={view === "read"}
                  onClick={() => setView("read")}
                  className={cx(
                    "cursor-pointer rounded px-1.5 py-0.5 text-[11px]",
                    view === "read" ? "bg-brand-soft text-brand-strong" : "text-stone-600",
                  )}
                  title="Preview"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => void saveWorkspace()}
              title={savedPair ? "Saved to Pinned Workspaces" : "Pin Doc + Board workspace"}
              className={button("ghost", "sm", "h-7 w-7 p-0")}
              aria-label="Save workspace pair"
            >
              {savedPair ? (
                <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
              )}
            </button>
            <Link
              href={`/d/${doc.id}`}
              className={button("ghost", "sm", "h-7 w-7 p-0")}
              title="Open full document"
              aria-label="Open full document"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </Link>
            <button
              type="button"
              onClick={() => {
                setSavedPair(false);
                onSelectDoc(null);
              }}
              className={button("ghost", "sm", "px-1.5 text-[11px]")}
            >
              Switch
            </button>
          </>
        ) : (
          <span className="flex-1 text-xs font-semibold text-stone-700">Doc beside canvas</span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close split doc pane"
          className={button("ghost", "sm", "h-7 w-7 p-0")}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {!docId ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-2.5">
            <p className="mb-1.5 text-[11px] font-medium text-stone-600">
              Create a paired doc for this board
            </p>
            <div className="flex gap-1.5">
              <select
                aria-label="Doc template"
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                className={cx(selectSmClass, "min-w-0 flex-1 bg-surface")}
              >
                {DOC_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={creating}
                onClick={() => void createPairedDoc()}
                className={button("primary", "sm")}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Create
              </button>
            </div>
          </div>

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter existing docs…"
            aria-label="Filter existing docs"
            className={cx(inputClass, "h-8 text-xs")}
          />

          <ul className="flex flex-col gap-1">
            {loadingList ? (
              <li className="py-4 text-center text-xs text-stone-500">Loading docs…</li>
            ) : docs.length === 0 ? (
              <li className="py-4 text-center text-xs text-stone-500">No matching docs yet.</li>
            ) : (
              docs.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => onSelectDoc(d.id)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-stone-200 px-2.5 py-2 text-start text-xs hover:border-brand/50 hover:bg-stone-50"
                  >
                    <span dir="auto" className="truncate font-medium text-stone-800">
                      {d.title}
                    </span>
                    {d.status && (
                      <span className="ms-2 shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                        {d.status}
                      </span>
                    )}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      ) : !doc ? (
        <div className="flex flex-1 items-center justify-center text-xs text-stone-500">
          Loading document…
        </div>
      ) : view === "edit" && canEditDoc ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <MarkdownEditor
            value={md}
            onChange={(next) => {
              setMd(next);
              scheduleSave();
            }}
            onDone={() => void save()}
            onBlur={() => {
              if (dirtyRef.current) void save();
            }}
            slashCommands
            fullHeight
            minRows={18}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/30">
          <DocPreview
            sceneId={doc.id}
            md={md}
            canEdit={canEditDoc}
            dark={dark}
            onChangeMd={(next) => {
              setMd(next);
              scheduleSave();
            }}
          />
        </div>
      )}
    </aside>
  );
}
