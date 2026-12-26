"use client";
// Docked Split View (Doc | Canvas) pane beside an open Excalidraw board (Phase 4A).
import { MarkdownEditor } from "@sabbora/rich-blocks/editor";
import type { LinkCompleter } from "@sabbora/rich-blocks/link-complete";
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
import { button, cx, iconButton, inputClass, selectSmClass, Tip } from "../../ui.tsx";

const completeLinks: LinkCompleter = async (kind, q) => {
  const res = await fetch(`/api/search/targets?kind=${kind}&q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const { results } = (await res.json()) as {
    results: { id: string; label: string; detail: string }[];
  };
  return results.map((r) => ({
    label: r.label,
    detail: r.detail,
    href: kind === "board" ? `/s/${r.id}` : `/u/${r.id}`,
  }));
};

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
  const [loadError, setLoadError] = useState<string | null>(null);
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
      setLoadError(null);
      return;
    }
    let cancelled = false;
    setDoc(null);
    setLoadError(null);
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 15_000);
    fetch(`/api/docs/${docId}`, { cache: "no-store", signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(
            r.status === 404 ? "Document not found (or not a doc)." : `Failed (${r.status})`,
          );
        }
        return (await r.json()) as LoadedDoc;
      })
      .then((d) => {
        if (cancelled) return;
        setDoc(d);
        setMd(d.docMd);
        versionRef.current = d.version;
        setStatus("saved");
        setView(roleCanEdit(d.role) ? "edit" : "read");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setLoadError(
          err instanceof Error && err.name === "AbortError"
            ? "Loading timed out. Try again or pick another doc."
            : err instanceof Error
              ? err.message
              : "Could not load document.",
        );
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ac.abort();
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
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-stone-200 px-3">
        {doc ? (
          <>
            <span dir="auto" className="min-w-0 flex-1 truncate text-sm font-semibold">
              {doc.title}
            </span>
            <Tip label={`Doc status: ${status}`}>
              <span
                className="inline-flex h-6 w-6 items-center justify-center text-stone-400"
                role="status"
                aria-label={`Doc status: ${status}`}
              >
                {status === "saved" && (
                  <CloudCheck className="h-4 w-4 text-emerald-600" aria-hidden />
                )}
                {status === "saving" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {status === "unsaved" && (
                  <span className="inline-block h-2 w-2 rounded-full bg-amber-500" aria-hidden />
                )}
                {(status === "error" || status === "conflict") && (
                  <TriangleAlert className="h-4 w-4 text-red-600" aria-hidden />
                )}
              </span>
            </Tip>
            {canEditDoc && (
              <div className="flex items-center gap-0.5 rounded-lg border border-stone-200 p-0.5">
                <Tip label="Edit Markdown">
                  <button
                    type="button"
                    aria-pressed={view === "edit"}
                    aria-label="Edit Markdown"
                    onClick={() => setView("edit")}
                    className={iconButton(view === "edit", "sm", "h-7 w-7 rounded-md")}
                  >
                    <FileCode2 className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                </Tip>
                <Tip label="Preview doc">
                  <button
                    type="button"
                    aria-pressed={view === "read"}
                    aria-label="Preview doc"
                    onClick={() => setView("read")}
                    className={iconButton(view === "read", "sm", "h-7 w-7 rounded-md")}
                  >
                    <Eye className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                </Tip>
              </div>
            )}
            <Tip
              label={savedPair ? "Saved to Pinned Workspaces" : "Pin Doc + Board workspace"}
              align="end"
            >
              <button
                type="button"
                onClick={() => void saveWorkspace()}
                className={iconButton(false, "sm")}
                aria-label="Save workspace pair"
              >
                {savedPair ? (
                  <BookmarkCheck className="h-[18px] w-[18px] text-emerald-600" aria-hidden />
                ) : (
                  <BookmarkPlus className="h-[18px] w-[18px]" aria-hidden />
                )}
              </button>
            </Tip>
            <Tip label="Open full document" align="end">
              <Link
                href={`/d/${doc.id}`}
                className={iconButton(false, "sm")}
                aria-label="Open full document"
              >
                <ExternalLink className="h-[18px] w-[18px]" aria-hidden />
              </Link>
            </Tip>
            <Tip label="Switch to another document" align="end">
              <button
                type="button"
                onClick={() => {
                  setSavedPair(false);
                  onSelectDoc(null);
                }}
                className={button("ghost", "sm", "h-8 px-2 text-xs font-medium")}
              >
                Switch
              </button>
            </Tip>
          </>
        ) : (
          <span className="flex-1 text-sm font-semibold text-stone-700">Doc beside canvas</span>
        )}
        <Tip label="Close side-by-side doc" align="end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close split doc pane"
            className={iconButton(false, "sm")}
          >
            <X className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </Tip>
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
      ) : loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-stone-600">
          <TriangleAlert className="h-5 w-5 text-red-600" aria-hidden />
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoadError(null);
              onSelectDoc(null);
            }}
            className={button("secondary", "sm")}
          >
            Back to docs list
          </button>
        </div>
      ) : !doc ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-stone-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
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
            complete={completeLinks}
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
            dir={
              doc.properties?.dir === "rtl" || doc.properties?.dir === "ltr"
                ? doc.properties.dir
                : "auto"
            }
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
