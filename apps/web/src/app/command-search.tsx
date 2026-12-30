"use client";
// Global command palette search (Cmd/Ctrl+K) across boards, text, Markdown, notes, and comments.
// Uses /api/search (keyset-paginated with full access checks and Arabic + English support).
import {
  CalendarDays,
  CheckSquare,
  FilePlus2,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Moon,
  Network,
  Plus,
  Search,
  Shuffle,
  StickyNote,
  Tags,
  Type,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SearchHit, SearchHitKind } from "../lib/search-index.ts";
import { cx, iconButton, Tip } from "./ui.tsx";

type FilterKind = "all" | SearchHitKind;

const FILTERS: { value: FilterKind; label: string }[] = [
  { value: "all", label: "All" },
  { value: "doc", label: "Docs" },
  { value: "title", label: "Boards" },
  { value: "markdown", label: "Markdown" },
  { value: "text", label: "Text" },
  { value: "note", label: "Notes" },
  { value: "comment", label: "Comments" },
];

const KIND_META: Record<SearchHitKind, { label: string; Icon: typeof FileText }> = {
  doc: { label: "Doc", Icon: FileText },
  title: { label: "Board", Icon: LayoutDashboard },
  markdown: { label: "Markdown", Icon: FileText },
  text: { label: "Text", Icon: Type },
  note: { label: "Note", Icon: StickyNote },
  comment: { label: "Comment", Icon: MessageSquare },
};

type Props = {
  /** compact icon-only trigger (used on the board top bar) vs wide pill (app header) */
  compact?: boolean;
  /** when mounted inside an open board, jumping to an element on the same board skips reload */
  currentSceneId?: string;
  onJumpSameBoard?: (elementId: string | null, url: string) => void;
};

export function CommandSearch({ compact = false, currentSceneId, onJumpSameBoard }: Props) {
  const router = useRouter();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [isMac, setIsMac] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad|iPod/.test(navigator.platform));
  }, []);

  // Global Cmd+K / Ctrl+K shortcut (captured before Excalidraw shortcuts)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyK") {
        e.preventDefault();
        e.stopPropagation();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Focus input whenever opened and reset selection
  useEffect(() => {
    if (!open) return;
    setActive(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const isCommandMode = query.trimStart().startsWith(">");
  const cmdQuery = isCommandMode ? query.trimStart().slice(1).trim().toLowerCase() : "";

  const commands = [
    {
      id: "daily",
      label: "Open today's daily note",
      detail: "Creates YYYY-MM-DD inside Daily/",
      Icon: CalendarDays,
      run: async () => {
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
        }
      },
    },
    {
      id: "new-board",
      label: "New board",
      detail: "Create a blank whiteboard",
      Icon: Plus,
      run: async () => {
        const m = /^\/spaces\/(spc_[0-9a-z]+)/.exec(window.location.pathname);
        if (!m?.[1]) {
          router.push("/");
          return;
        }
        const res = await fetch("/api/scenes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ spaceId: m[1] }),
        });
        if (res.ok) router.push(`/s/${((await res.json()) as { id: string }).id}`);
      },
    },
    {
      id: "new-doc",
      label: "New doc",
      detail: "Create a blank Markdown document",
      Icon: FilePlus2,
      run: async () => {
        const m = /^\/spaces\/(spc_[0-9a-z]+)/.exec(window.location.pathname);
        if (!m?.[1]) {
          router.push("/");
          return;
        }
        const res = await fetch("/api/docs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ spaceId: m[1], template: "blank" }),
        });
        if (res.ok) router.push(`/d/${((await res.json()) as { id: string }).id}`);
      },
    },
    {
      id: "random",
      label: "Open random note",
      detail: "Jump to a random doc or board you can open",
      Icon: Shuffle,
      run: async () => {
        const here = /^\/(?:d|s)\/([^/?#]+)/.exec(window.location.pathname)?.[1] ?? "";
        const res = await fetch(`/api/scenes/random?exclude=${encodeURIComponent(here)}`, {
          cache: "no-store",
        });
        if (res.ok) router.push(((await res.json()) as { url: string }).url);
      },
    },
    {
      id: "graph",
      label: "Open Knowledge Graph",
      detail: "Global view of connected docs & boards",
      Icon: Network,
      run: async () => router.push("/graph"),
    },
    {
      id: "pdfs",
      label: "Open PDFs library",
      detail: "Annotated PDF++ documents",
      Icon: FileText,
      run: async () => router.push("/pdfs"),
    },
    {
      id: "review",
      label: "Open Spaced Repetition Review",
      detail: "Daily SM-2 flashcards",
      Icon: GraduationCap,
      run: async () => router.push("/review"),
    },
    {
      id: "tasks",
      label: "Open Tasks aggregator",
      detail: "All unchecked checkboxes across Docs",
      Icon: CheckSquare,
      run: async () => router.push("/tasks"),
    },
    {
      id: "properties",
      label: "Open Properties & Tags manager",
      detail: "Audit, rename, and merge tags globally",
      Icon: Tags,
      run: async () => router.push("/properties"),
    },
    {
      id: "theme",
      label: "Toggle light / dark theme",
      detail: "Switch color scheme immediately",
      Icon: Moon,
      run: async () => {
        const nextDark = !document.documentElement.classList.contains("dark");
        document.documentElement.classList.toggle("dark", nextDark);
        localStorage.setItem("sabbora:theme", nextDark ? "dark" : "light");
      },
    },
  ].filter(
    (c) =>
      !cmdQuery ||
      c.label.toLowerCase().includes(cmdQuery) ||
      c.detail.toLowerCase().includes(cmdQuery),
  );

  // Debounced search fetch (skipped in > command mode)
  useEffect(() => {
    if (!open || isCommandMode) {
      if (isCommandMode) {
        setLoading(false);
        setError(null);
      }
      return;
    }
    const current = ++reqId.current;
    const timer = setTimeout(
      async () => {
        setLoading(true);
        setError(null);
        try {
          const params = new URLSearchParams({ type: filter, limit: "25" });
          if (query.trim()) params.set("q", query.trim());
          const res = await fetch(`/api/search?${params.toString()}`, { cache: "no-store" });
          if (!res.ok) throw new Error(`search failed (${res.status})`);
          const data = (await res.json()) as { results: SearchHit[]; truncated?: boolean };
          if (reqId.current !== current) return;
          setResults(data.results ?? []);
          setTruncated(Boolean(data.truncated));
          setActive(0);
        } catch (err) {
          if (reqId.current !== current) return;
          setError(err instanceof Error ? err.message : "Search failed");
          setResults([]);
          setTruncated(false);
        } finally {
          if (reqId.current === current) setLoading(false);
        }
      },
      query.trim() ? 180 : 0,
    );
    return () => clearTimeout(timer);
  }, [open, query, filter, isCommandMode]);

  const navigate = useCallback(
    (hit: SearchHit) => {
      setOpen(false);
      if (currentSceneId && hit.board_id === currentSceneId && onJumpSameBoard) {
        onJumpSameBoard(hit.element_id, hit.url);
        return;
      }
      router.push(hit.url);
    },
    [currentSceneId, onJumpSameBoard, router],
  );

  const onDialogKeyDown = (e: React.KeyboardEvent) => {
    // Isolate keystrokes from Excalidraw's global keyboard listener
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (isCommandMode) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((i) => (commands.length ? (i + 1) % commands.length : 0));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive((i) => (commands.length ? (i - 1 + commands.length) % commands.length : 0));
        return;
      }
      if (e.key === "Enter" && commands[active]) {
        e.preventDefault();
        setOpen(false);
        void commands[active].run();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
      return;
    }
    if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      navigate(results[active]);
    }
  };

  const kbd = isMac ? "⌘K" : "Ctrl K";

  return (
    <>
      {compact ? (
        <Tip label={`Search workspace (${kbd})`}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            data-testid="global-search-trigger"
            aria-label={`Search workspace (${kbd})`}
            className={iconButton(false, "md")}
          >
            <Search className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </Tip>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-testid="global-search-trigger"
          aria-label={`Search workspace (${kbd})`}
          className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 text-sm text-stone-500 transition-colors hover:border-stone-300 hover:bg-surface hover:text-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand xl:px-3.5"
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden />
          <span className="hidden xl:inline">Search…</span>
          <kbd className="hidden rounded border border-stone-200 bg-surface px-1.5 py-0.5 font-sans text-[11px] font-medium text-stone-500 xl:inline">
            {kbd}
          </kbd>
        </button>
      )}

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[1000] flex items-start justify-center px-4 pt-[12vh]">
            <button
              type="button"
              aria-label="Close search"
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 cursor-default bg-black/40 backdrop-blur-[1px]"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              data-testid="global-search-dialog"
              onKeyDown={onDialogKeyDown}
              onKeyUp={(e) => e.stopPropagation()}
              className="relative z-10 flex max-h-[72vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-2xl"
            >
              <h2 id={titleId} className="sr-only">
                Global search
              </h2>
              <div className="flex items-center gap-2 border-b border-stone-200 px-3 py-2.5">
                <Search className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                <input
                  ref={inputRef}
                  type="text"
                  dir="auto"
                  data-testid="global-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search or type > for commands…"
                  className="min-w-0 flex-1 bg-transparent text-sm text-stone-900 outline-none placeholder:text-stone-400"
                />
                {loading && (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-stone-400" aria-hidden />
                )}
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                    className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close search"
                  className="rounded border border-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-500 hover:bg-stone-100"
                >
                  Esc
                </button>
              </div>

              {!isCommandMode && (
                <div className="flex flex-wrap gap-1 border-b border-stone-100 px-3 py-2">
                  {FILTERS.map((f) => (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => setFilter(f.value)}
                      aria-pressed={filter === f.value}
                      className={cx(
                        "cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                        filter === f.value
                          ? "bg-brand-soft text-brand-strong"
                          : "text-stone-600 hover:bg-stone-100",
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto p-2" role="listbox">
                {isCommandMode ? (
                  commands.length === 0 ? (
                    <p className="px-2 py-8 text-center text-xs text-stone-500">
                      No matching commands.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      <p className="px-2.5 pt-1 pb-1 text-[10px] font-semibold tracking-wide text-stone-400 uppercase">
                        Commands
                      </p>
                      {commands.map((cmd, idx) => {
                        const selected = idx === active;
                        return (
                          <button
                            key={cmd.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            data-testid={`palette-cmd-${cmd.id}`}
                            onMouseEnter={() => setActive(idx)}
                            onClick={() => {
                              setOpen(false);
                              void cmd.run();
                            }}
                            className={cx(
                              "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start transition-colors",
                              selected ? "bg-brand-soft/70" : "hover:bg-stone-50",
                            )}
                          >
                            <cmd.Icon
                              className={cx(
                                "h-4 w-4 shrink-0",
                                selected ? "text-brand-strong" : "text-stone-500",
                              )}
                              aria-hidden
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium text-stone-900">{cmd.label}</div>
                              <div className="text-xs text-stone-500">{cmd.detail}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <>
                    {error && (
                      <p className="px-2 py-6 text-center text-xs text-red-600" role="alert">
                        {error}
                      </p>
                    )}
                    {!error && !loading && results.length === 0 && (
                      <p className="px-2 py-8 text-center text-xs text-stone-500">
                        {query.trim()
                          ? `No accessible matches for "${query.trim()}".`
                          : "Type to search across your boards, notes, and comments."}
                      </p>
                    )}
                    {!error && results.length > 0 && (
                      <div className="flex flex-col gap-0.5">
                        {!query.trim() && (
                          <p className="px-2.5 pt-1 pb-1 text-[10px] font-semibold tracking-wide text-stone-400 uppercase">
                            Recent items
                          </p>
                        )}
                        {results.map((hit, idx) => {
                          const meta = KIND_META[hit.kind];
                          const Icon = meta.Icon;
                          const selected = idx === active;
                          return (
                            <button
                              key={`${hit.board_id}|${hit.kind}|${hit.element_id ?? ""}|${hit.url}|${hit.snippet}`}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onMouseEnter={() => setActive(idx)}
                              onClick={() => navigate(hit)}
                              data-testid="global-search-result"
                              className={cx(
                                "flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-start transition-colors",
                                selected ? "bg-brand-soft/70" : "hover:bg-stone-50",
                              )}
                            >
                              <Icon
                                className={cx(
                                  "mt-0.5 h-4 w-4 shrink-0",
                                  selected ? "text-brand-strong" : "text-stone-400",
                                )}
                                aria-hidden
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span
                                    dir="auto"
                                    className="truncate text-sm font-medium text-stone-900"
                                  >
                                    {hit.board_title}
                                  </span>
                                  <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                                    {meta.label}
                                  </span>
                                </div>
                                {hit.snippet && (
                                  <p
                                    dir="auto"
                                    className="mt-0.5 line-clamp-2 text-xs text-stone-500"
                                  >
                                    {hit.snippet}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                        {truncated && (
                          <p className="px-2.5 py-1.5 text-[11px] text-stone-400">
                            More matches exist — try narrowing your query or picking a filter.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-stone-100 px-3 py-1.5 text-[10px] text-stone-400">
                <span>↑↓ navigate · Enter open · &gt; commands</span>
                <span>tag: status: kind:doc</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
