"use client";
// Board comments (P3.4, plan 0001 step 2). Threads are pinned to an element (the pin follows it)
// or to a spot on the board. Pins sit on the board as the author's avatar; the list lives in the
// sidebar's Comments tab: open / resolved / mine, replies, @mentions, edit and delete your own,
// resolve. Messages are plain text (no Markdown): a comment is a short conversation, notes are
// the documents. Everything reloads live when someone else comments (realtime "board-event").
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  Check,
  Eye,
  EyeOff,
  MessageCirclePlus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ThreadDto } from "../../../../lib/comments.ts";
import { initials } from "../../../ui.tsx";

type Props = {
  api: ExcalidrawImperativeAPI;
  sceneId: string;
  canComment: boolean;
  canEdit: boolean;
  /** the sidebar's Comments tab is showing */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** where the list shows: the sidebar's Comments tab */
  host: HTMLElement | null;
  onCount?: (open: number) => void;
};
type Filter = "open" | "resolved" | "mine";
type Mention = { id: string; name: string };
type Draft = { elementId: string | null; x: number; y: number };
type Pin = { id: string; left: number; top: number; name: string; count: number; active: boolean };

const PALETTE = ["#6965db", "#e8590c", "#2f9e44", "#1971c2", "#c2255c", "#0c8599", "#9c36b5"];
const colorOf = (name: string) => {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length] as string;
};

const rtf =
  typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat("en", { numeric: "auto" }) : null;
export function timeAgo(iso: string, now = Date.now()) {
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(s);
  if (!rtf || abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), "day");
  return new Date(iso).toLocaleDateString();
}

async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error;
    throw new Error(msg ?? `request failed (${res.status})`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.4, background: colorOf(name) }}
    >
      {initials(name)}
    </span>
  );
}

/** the message with @mentions highlighted; plain text, so nothing in it is ever HTML */
function Body({ text, mentions }: { text: string; mentions: Mention[] }) {
  const parts = useMemo(() => {
    const names = mentions.map((m) => `@${m.name}`).sort((a, b) => b.length - a.length);
    if (!names.length) return [text];
    const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return text.split(new RegExp(`(${esc.join("|")})`, "g"));
  }, [text, mentions]);
  return (
    <p dir="auto" className="text-sm break-words whitespace-pre-wrap">
      {parts.map((p, i) =>
        p.startsWith("@") && mentions.some((m) => `@${m.name}` === p) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of one string, never reordered
          <span key={i} className="rounded bg-brand-soft px-0.5 font-medium text-brand-strong">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </p>
  );
}

/** a textarea that suggests people after "@" and tracks who was mentioned */
function Composer({
  placeholder,
  initial = "",
  initialMentions = [],
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus,
  testId,
}: {
  placeholder: string;
  initial?: string;
  initialMentions?: Mention[];
  submitLabel: string;
  onSubmit: (body: string, mentions: string[]) => Promise<void>;
  onCancel?: () => void;
  autoFocus?: boolean;
  testId?: string;
}) {
  const [text, setText] = useState(initial);
  const [mentions, setMentions] = useState<Mention[]>(initialMentions);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [people, setPeople] = useState<Mention[]>([]);
  const [pick, setPick] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (query === null || query.length < 1) {
      setPeople([]);
      return;
    }
    const ctl = new AbortController();
    fetch(`/api/principals?q=${encodeURIComponent(query)}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : { results: [] }))
      .then((r: { results: { principalType: string; principalId: string; name: string }[] }) => {
        setPeople(
          r.results
            .filter((p) => p.principalType === "user")
            .slice(0, 6)
            .map((p) => ({ id: p.principalId, name: p.name })),
        );
        setPick(0);
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [query]);

  const onType = (value: string) => {
    setText(value);
    const caret = box.current?.selectionStart ?? value.length;
    const m = /(?:^|\s)@([^\s@]{0,40})$/.exec(value.slice(0, caret));
    setQuery(m ? (m[1] ?? "") : null);
  };
  const choose = (p: Mention) => {
    const el = box.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([^\s@]{0,40})$/, `@${p.name} `);
    setText(before + text.slice(caret));
    setMentions((m) => (m.some((x) => x.id === p.id) ? m : [...m, p]));
    setQuery(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  };
  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      // only people still named in the text count as mentioned
      await onSubmit(
        body,
        mentions.filter((m) => body.includes(`@${m.name}`)).map((m) => m.id),
      );
      setText("");
      setMentions([]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex flex-col gap-1.5">
      <textarea
        ref={box}
        dir="auto"
        rows={2}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        data-testid={testId}
        // biome-ignore lint/a11y/noAutofocus: opened on purpose by a click
        autoFocus={autoFocus}
        onChange={(e) => onType(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (people.length && query !== null) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setPick((i) => (i + 1) % people.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setPick((i) => (i - 1 + people.length) % people.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              choose(people[pick] as Mention);
              return;
            }
          }
          if (e.key === "Escape") {
            if (query !== null) setQuery(null);
            else onCancel?.();
          }
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit();
        }}
        className="w-full resize-y rounded-md border border-stone-200 bg-surface px-2 py-1.5 text-sm outline-none focus:border-brand"
      />
      {query !== null && people.length > 0 && (
        <ul
          aria-label="People"
          className="absolute top-full z-30 mt-1 w-full overflow-hidden rounded-md border border-stone-200 bg-surface shadow-lg"
        >
          {people.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                aria-current={i === pick || undefined}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(p);
                }}
                className={`flex w-full items-center gap-2 px-2 py-1.5 text-start text-sm ${i === pick ? "bg-brand-soft" : "hover:bg-stone-50"}`}
              >
                <Avatar name={p.name} size={20} />
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-end gap-2 text-xs">
        <span className="me-auto text-stone-400">@ to mention · Ctrl+Enter</span>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded px-2 py-1 text-stone-600 hover:bg-stone-100"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          disabled={!text.trim() || busy}
          onClick={() => void submit()}
          className="rounded bg-brand px-3 py-1 font-medium text-white hover:bg-brand-strong disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

export function CommentsPanel({
  api,
  sceneId,
  canComment,
  canEdit,
  open,
  onOpenChange,
  host,
  onCount,
}: Props) {
  const base = `/api/scenes/${sceneId}/comments`;
  const [threads, setThreads] = useState<ThreadDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const [active, setActive] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showPins, setShowPins] = useState(true);
  const [pins, setPins] = useState<Pin[]>([]);
  const [draftAt, setDraftAt] = useState<{ left: number; top: number } | null>(null);
  const cards = useRef(new Map<string, HTMLElement>());

  const load = useCallback(
    () =>
      call<{ threads: ThreadDto[] }>(base, "GET")
        .then((r) => {
          setThreads(r.threads);
          setError(null);
        })
        .catch((e) => setError((e as Error).message)),
    [base],
  );
  useEffect(() => {
    void load();
    const onEvent = (e: Event) => {
      if ((e as CustomEvent<{ kind?: string }>).detail?.kind === "comments") void load();
    };
    const onFocus = () => void load();
    window.addEventListener("sab:board-event", onEvent);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("sab:board-event", onEvent);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const openThreads = useMemo(() => threads.filter((t) => !t.resolved), [threads]);
  useEffect(() => onCount?.(openThreads.length), [openThreads.length, onCount]);

  const shown = useMemo(
    () =>
      threads.filter((t) =>
        filter === "open"
          ? !t.resolved
          : filter === "resolved"
            ? t.resolved
            : t.mine || t.comments.some((c) => c.mine),
      ),
    [threads, filter],
  );

  // Scroll only our list to the card. scrollIntoView also scrolled Excalidraw's sidebar, which is
  // overflow:hidden, so its header and the tabs went off the top and could not be scrolled back.
  const listRef = useRef<HTMLDivElement | null>(null);
  const revealCard = useCallback((id: string) => {
    const list = listRef.current;
    const card = cards.current.get(id);
    if (!list || !card) return;
    const top =
      card.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    list.scrollTo({ top: Math.max(0, top - 8), behavior: "smooth" });
  }, []);

  const focusThread = useCallback(
    (id: string) => {
      onOpenChange(true);
      setActive(id);
      const t = threads.find((x) => x.id === id);
      if (t?.resolved) setFilter("resolved");
      else setFilter((f) => (f === "resolved" ? "open" : f));
      requestAnimationFrame(() => requestAnimationFrame(() => revealCard(id)));
    },
    [onOpenChange, threads, revealCard],
  );

  /** the scene point of a thread's pin: on its element when it still exists */
  const pinPoint = useCallback(
    (t: { elementId: string | null; x: number; y: number }) => {
      if (t.elementId) {
        const el = api.getSceneElements().find((e) => e.id === t.elementId);
        if (el) return { x: el.x + t.x, y: el.y + t.y };
      }
      return { x: t.x, y: t.y };
    },
    [api],
  );

  // pins follow scroll, zoom and their elements (a cheap signature check every frame)
  useEffect(() => {
    let frame = 0;
    let last = "";
    const ids = new Set(openThreads.map((t) => t.elementId).filter(Boolean));
    const update = () => {
      frame = requestAnimationFrame(update);
      const s = api.getAppState();
      let sig = `${s.scrollX},${s.scrollY},${s.zoom.value},${showPins},${active},${draft?.x},${draft?.y}`;
      for (const e of api.getSceneElements()) if (ids.has(e.id)) sig += `|${e.id}:${e.version}`;
      if (sig === last) return;
      last = sig;
      const z = s.zoom.value;
      const toScreen = (p: { x: number; y: number }) => ({
        left: (p.x + s.scrollX) * z,
        top: (p.y + s.scrollY) * z,
      });
      setPins(
        showPins
          ? openThreads.map((t) => ({
              id: t.id,
              ...toScreen(pinPoint(t)),
              name: t.comments[0]?.author.name ?? "?",
              count: t.comments.length,
              active: t.id === active,
            }))
          : [],
      );
      setDraftAt(draft ? toScreen(pinPoint(draft)) : null);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, [api, openThreads, showPins, active, draft, pinPoint]);

  // "Add comment": with a selection, the pin goes on its first element; otherwise click the board
  const startComment = () => {
    const s = api.getAppState();
    const ids = Object.keys(s.selectedElementIds).filter((id) => s.selectedElementIds[id]);
    const el = ids.length ? api.getSceneElements().find((e) => e.id === ids[0]) : undefined;
    if (el) {
      setDraft({ elementId: el.id, x: el.width, y: 0 });
      return;
    }
    setPlacing(true);
  };
  useEffect(() => {
    if (!placing) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.tagName !== "CANVAS") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const s = api.getAppState();
      const x = (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX;
      const y = (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY;
      // on an element: the pin follows it
      const all = api.getSceneElements();
      let hit: (typeof all)[number] | undefined;
      for (let i = all.length - 1; i >= 0; i--) {
        const el = all[i];
        if (!el || (el.type === "text" && el.containerId)) continue;
        const x0 = Math.min(el.x, el.x + el.width);
        const y0 = Math.min(el.y, el.y + el.height);
        if (x >= x0 && x <= x0 + Math.abs(el.width) && y >= y0 && y <= y0 + Math.abs(el.height)) {
          hit = el;
          break;
        }
      }
      setDraft(hit ? { elementId: hit.id, x: x - hit.x, y: y - hit.y } : { elementId: null, x, y });
      setPlacing(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPlacing(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    document.body.dataset.commentPlacing = "true";
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      delete document.body.dataset.commentPlacing;
    };
  }, [placing, api]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
      throw e;
    }
  };
  const create = (body: string, mentions: string[]) =>
    act(async () => {
      if (!draft) return;
      const r = await call<{ id: string }>(base, "POST", { ...draft, body, mentions });
      setDraft(null);
      setActive(r.id);
      setFilter("open");
      onOpenChange(true);
    });

  const list = (
    <section
      aria-label="Comments"
      data-testid="comments-panel"
      className="flex h-full min-h-0 flex-col bg-surface"
    >
      <header className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
        <h2 className="text-sm font-semibold">Comments</h2>
        <span className="text-xs text-stone-500">{openThreads.length}</span>
        <div className="flex-1" />
        <button
          type="button"
          aria-pressed={!showPins}
          title={showPins ? "Hide pins on the board" : "Show pins on the board"}
          onClick={() => setShowPins((v) => !v)}
          className="rounded p-1 text-stone-500 hover:bg-stone-100"
        >
          {showPins ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
        </button>
        {canComment && (
          <button
            type="button"
            data-testid="comment-add"
            aria-pressed={placing}
            onClick={() => (placing ? setPlacing(false) : startComment())}
            className="flex items-center gap-1 rounded bg-brand px-2 py-1 text-xs font-medium text-white hover:bg-brand-strong"
          >
            <MessageCirclePlus className="h-3.5 w-3.5" aria-hidden />
            {placing ? "Click the board…" : "Comment"}
          </button>
        )}
      </header>
      <div role="tablist" aria-label="Filter" className="flex gap-1 px-3 pt-2 text-xs">
        {(["open", "resolved", "mine"] as const).map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-2.5 py-0.5 capitalize ${filter === f ? "bg-brand-soft font-medium text-brand-strong" : "text-stone-600 hover:bg-stone-100"}`}
          >
            {f === "mine" ? "Mine" : f}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mx-3 mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
          {error}
        </p>
      )}
      <div
        ref={listRef}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3"
      >
        {shown.length === 0 && (
          <p className="px-2 py-8 text-center text-sm text-stone-500">
            {filter === "open"
              ? canComment
                ? "No open comments. Press “Comment”, then click the board or an element."
                : "No open comments."
              : filter === "resolved"
                ? "Nothing resolved yet."
                : "You haven't commented here yet."}
          </p>
        )}
        {shown.map((t) => {
          const first = t.comments[0];
          if (!first) return null;
          const isActive = active === t.id;
          const replies = t.comments.slice(1);
          const canResolve = canComment && (canEdit || t.mine);
          // same rule as the server: editors, or a thread with only your own messages
          const canDelete = canComment && (canEdit || t.comments.every((c) => c.mine));
          return (
            <article
              key={t.id}
              ref={(el) => {
                if (el) cards.current.set(t.id, el);
                else cards.current.delete(t.id);
              }}
              data-testid="comment-thread"
              aria-current={isActive || undefined}
              className={`rounded-lg border p-2.5 transition-colors ${isActive ? "border-brand bg-brand-soft/30" : "border-stone-200 hover:border-stone-300"}`}
            >
              <div className="flex items-start gap-1">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 flex-col gap-1 text-start"
                  onClick={() => {
                    setActive(isActive ? null : t.id);
                    if (!isActive) {
                      const p = pinPoint(t);
                      const s = api.getAppState();
                      api.updateScene({
                        appState: {
                          scrollX: s.width / 2 / s.zoom.value - p.x,
                          scrollY: s.height / 2 / s.zoom.value - p.y,
                        } as never,
                      });
                    }
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Avatar name={first.author.name} />
                    <span className="truncate text-sm font-medium">{first.author.name}</span>
                    {first.viaAi && (
                      <span title="Written by an AI assistant">
                        <Sparkles className="h-3 w-3 text-brand" aria-label="AI" />
                      </span>
                    )}
                    <span className="text-xs text-stone-400">· {timeAgo(first.createdAt)}</span>
                    {t.resolved && (
                      <span className="ms-auto rounded-full bg-emerald-50 px-1.5 text-[10px] text-emerald-700">
                        Resolved
                      </span>
                    )}
                  </span>
                  {!isActive && (
                    <>
                      <span className="line-clamp-3">
                        <Body text={first.body} mentions={first.mentions} />
                      </span>
                      {replies.length > 0 && (
                        <span className="text-xs font-medium text-brand">
                          {replies.length} {replies.length === 1 ? "reply" : "replies"}
                        </span>
                      )}
                    </>
                  )}
                </button>
                {isActive && canDelete && (
                  <button
                    type="button"
                    data-testid="comment-thread-delete"
                    title="Delete thread"
                    aria-label="Delete thread"
                    onClick={() => {
                      const n = t.comments.length;
                      if (
                        !window.confirm(
                          n > 1
                            ? `Delete this thread and its ${n} messages?`
                            : "Delete this comment?",
                        )
                      )
                        return;
                      void act(async () => {
                        await call(`${base}/${t.id}`, "DELETE");
                        setActive(null);
                      }).catch(() => {});
                    }}
                    className="shrink-0 rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
              {isActive && (
                <div className="mt-1 flex flex-col gap-2">
                  {t.comments.map((c, i) => (
                    <div
                      key={c.id}
                      data-testid="comment"
                      className={i ? "border-t border-stone-100 pt-2" : ""}
                    >
                      {i > 0 && (
                        <div className="mb-0.5 flex items-center gap-2">
                          <Avatar name={c.author.name} size={20} />
                          <span className="text-xs font-medium">{c.author.name}</span>
                          {c.viaAi && <Sparkles className="h-3 w-3 text-brand" aria-label="AI" />}
                          <span className="text-xs text-stone-400">· {timeAgo(c.createdAt)}</span>
                        </div>
                      )}
                      {editing === c.id ? (
                        <Composer
                          placeholder="Edit comment"
                          initial={c.body}
                          initialMentions={c.mentions}
                          submitLabel="Save"
                          autoFocus
                          onCancel={() => setEditing(null)}
                          onSubmit={(body, mentions) =>
                            act(async () => {
                              await call(`${base}/messages/${c.id}`, "PATCH", { body, mentions });
                              setEditing(null);
                            })
                          }
                        />
                      ) : (
                        <Body text={c.body} mentions={c.mentions} />
                      )}
                      <div className="mt-0.5 flex gap-2 text-[11px] text-stone-400">
                        {c.editedAt && <span>edited</span>}
                        {c.mine && canComment && editing !== c.id && (
                          <button
                            type="button"
                            className="hover:text-stone-700"
                            onClick={() => setEditing(c.id)}
                          >
                            Edit
                          </button>
                        )}
                        {(c.mine || canEdit) && canComment && (
                          <button
                            type="button"
                            className="hover:text-red-700"
                            onClick={() => {
                              if (!window.confirm("Delete this message?")) return;
                              void act(() => call(`${base}/messages/${c.id}`, "DELETE")).catch(
                                () => {},
                              );
                            }}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {canComment && (
                    <Composer
                      placeholder="Reply"
                      submitLabel="Reply"
                      testId="comment-reply"
                      onSubmit={(body, mentions) =>
                        act(() => call(`${base}/${t.id}`, "POST", { body, mentions }))
                      }
                    />
                  )}
                  {canResolve && (
                    <button
                      type="button"
                      data-testid="comment-resolve"
                      onClick={() =>
                        void act(() =>
                          call(`${base}/${t.id}`, "PATCH", { resolved: !t.resolved }),
                        ).catch(() => {})
                      }
                      className="flex items-center gap-1 self-start rounded px-2 py-1 text-xs text-stone-600 hover:bg-stone-100"
                    >
                      {t.resolved ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reopen
                        </>
                      ) : (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden /> Resolve
                        </>
                      )}
                    </button>
                  )}
                  {t.resolved && t.resolvedBy && (
                    <p className="text-[11px] text-stone-400">Resolved by {t.resolvedBy}</p>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );

  return (
    <>
      {/* pins on the board: the author's avatar, with the reply count */}
      <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
        {pins.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid="comment-pin"
            title={`${p.name} · ${p.count} ${p.count === 1 ? "comment" : "comments"}`}
            onClick={() => focusThread(p.id)}
            className={`pointer-events-auto absolute flex -translate-y-full items-center rounded-full rounded-bl-none p-0.5 shadow-md ring-2 transition-transform hover:scale-110 ${p.active ? "bg-brand ring-brand" : "bg-surface ring-surface"}`}
            style={{ left: p.left, top: p.top }}
          >
            <Avatar name={p.name} size={26} />
            {p.count > 1 && (
              <span
                className={`px-1 text-[10px] font-semibold ${p.active ? "text-white" : "text-stone-600"}`}
              >
                {p.count}
              </span>
            )}
          </button>
        ))}
        {draft && draftAt && (
          <div
            className="pointer-events-auto absolute w-72 rounded-lg border border-stone-200 bg-surface p-2 shadow-xl"
            style={{ left: draftAt.left + 8, top: draftAt.top + 8 }}
            data-testid="comment-draft"
          >
            <div className="mb-1 flex items-center justify-between text-xs text-stone-500">
              <span>New comment{draft.elementId ? " on this element" : ""}</span>
              <button
                type="button"
                aria-label="Cancel comment"
                onClick={() => setDraft(null)}
                className="rounded p-0.5 hover:bg-stone-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <Composer
              placeholder="Write a comment"
              submitLabel="Comment"
              autoFocus
              testId="comment-input"
              onCancel={() => setDraft(null)}
              onSubmit={create}
            />
          </div>
        )}
      </div>
      {open && host && createPortal(list, host)}
    </>
  );
}
