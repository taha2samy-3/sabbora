"use client";
// Cross-Doc Task Aggregation Hub (/tasks): filter Open/Mine/Completed/All, inline metadata pills
// (@assignee, due:YYYY-MM-DD, #p1..#p3), quick + Add task, and conflict-safe live toggle.
import { linkMarkdown, linkTrigger } from "@sabbora/rich-blocks/link-complete";
import {
  ArrowUpRight,
  CalendarDays,
  CheckSquare,
  FileText,
  Loader2,
  Plus,
  User,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTaskDisplayText } from "../../lib/doc-tasks.ts";
import { Badge, button, cx, inputClass, selectClass } from "../ui.tsx";

type PersonOption = { id: string; label: string; detail: string };

type TaskItem = {
  docId: string;
  docTitle: string;
  tags: string[];
  editable: boolean;
  updatedAt: string;
  mine: boolean;
  index: number;
  done: boolean;
  text: string;
  assignees: string[];
  dueDate: string | null;
  priority: 1 | 2 | 3 | null;
};

type DocOption = { id: string; title: string };

function localToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function TasksView() {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [docs, setDocs] = useState<DocOption[]>([]);
  const [meName, setMeName] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"open" | "mine" | "done" | "all">("open");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [newText, setNewText] = useState("");
  const [targetDocId, setTargetDocId] = useState("daily");
  const [adding, setAdding] = useState(false);
  const [mentionTrigger, setMentionTrigger] = useState<{ from: number; query: string } | null>(
    null,
  );
  const [mentionPeople, setMentionPeople] = useState<PersonOption[]>([]);
  const [mentionActive, setMentionActive] = useState(0);
  const newInputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef(0);
  const mentionReqRef = useRef(0);

  const today = useMemo(() => localToday(), []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/tasks", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        tasks: TaskItem[];
        docs?: DocOption[];
        me?: { name?: string };
      };
      setTasks(data.tasks ?? []);
      setDocs(data.docs ?? []);
      setMeName(data.me?.name ?? "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (item: TaskItem) => {
    setNotice(null);
    setTasks((prev) =>
      prev.map((t) =>
        t.docId === item.docId && t.index === item.index ? { ...t, done: !t.done } : t,
      ),
    );
    const res = await fetch("/api/tasks/toggle", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ docId: item.docId, index: item.index, expectedText: item.text }),
    });
    if (res.status === 409) {
      setNotice("That doc changed in another tab — refreshed task list.");
      await load();
      return;
    }
    if (!res.ok) {
      setNotice("Could not update task.");
      await load();
    }
  };

  const addTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text || adding) return;
    setAdding(true);
    setNotice(null);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text,
          docId: targetDocId === "daily" ? "daily" : targetDocId,
          date: localToday(),
        }),
      });
      if (!res.ok) {
        setNotice(res.status === 409 ? "Doc changed concurrently — retry." : "Could not add task.");
        return;
      }
      setNewText("");
      setMentionTrigger(null);
      setMentionPeople([]);
      await load();
    } finally {
      setAdding(false);
    }
  };

  // Fetch people whenever the user types @ or @@ inside the "+ Add task" input.
  useEffect(() => {
    if (!mentionTrigger) {
      setMentionPeople([]);
      return;
    }
    const req = ++mentionReqRef.current;
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/search/targets?kind=person&q=${encodeURIComponent(mentionTrigger.query)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { results?: PersonOption[] };
        if (mentionReqRef.current !== req) return;
        setMentionPeople(data.results ?? []);
        setMentionActive(0);
      } catch {
        // ignore transient network errors
      }
    }, 80);
    return () => window.clearTimeout(t);
  }, [mentionTrigger]);

  const updateMentionFromInput = (val: string, pos: number) => {
    caretRef.current = pos;
    const tr = linkTrigger(val.slice(0, pos));
    if (tr?.kind === "person") {
      setMentionTrigger({ from: tr.from, query: tr.query });
    } else {
      setMentionTrigger(null);
    }
  };

  const pickMention = (p: PersonOption) => {
    if (!mentionTrigger) return;
    const insert = `${linkMarkdown("person", { label: p.label, detail: p.detail, href: `/u/${p.id}` })} `;
    const before = newText.slice(0, mentionTrigger.from);
    const after = newText.slice(caretRef.current);
    const next = `${before}${insert}${after}`;
    setNewText(next);
    setMentionTrigger(null);
    setMentionPeople([]);
    const nextPos = before.length + insert.length;
    requestAnimationFrame(() => {
      newInputRef.current?.focus();
      newInputRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = tasks.filter((t) => {
      if (filter === "open" && t.done) return false;
      if (filter === "mine" && (t.done || !t.mine)) return false;
      if (filter === "done" && !t.done) return false;
      if (!q) return true;
      return (
        t.text.toLowerCase().includes(q) ||
        t.docTitle.toLowerCase().includes(q) ||
        t.tags.some((tg) => tg.toLowerCase().includes(q)) ||
        t.assignees.some((a) => a.toLowerCase().includes(q))
      );
    });
    // Sort: open before done → earliest due date → highest priority → newest doc update
    return [...filtered].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const ad = a.dueDate ?? "9999-99-99";
      const bd = b.dueDate ?? "9999-99-99";
      if (ad !== bd) return ad.localeCompare(bd);
      const ap = a.priority ?? 9;
      const bp = b.priority ?? 9;
      if (ap !== bp) return ap - bp;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [tasks, filter, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, { title: string; tags: string[]; items: TaskItem[] }>();
    for (const t of visible) {
      const g = map.get(t.docId) ?? { title: t.docTitle, tags: t.tags, items: [] };
      g.items.push(t);
      map.set(t.docId, g);
    }
    return [...map.entries()];
  }, [visible]);

  const openCount = tasks.filter((t) => !t.done).length;
  const mineCount = tasks.filter((t) => !t.done && t.mine).length;
  const doneCount = tasks.filter((t) => t.done).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-stone-500">
        <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden />
        Scanning documents for tasks…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={(e) => void addTask(e)}
        className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-surface p-3 shadow-xs"
      >
        <div className="relative min-w-60 flex-1">
          <input
            ref={newInputRef}
            value={newText}
            onChange={(e) => {
              setNewText(e.target.value);
              updateMentionFromInput(
                e.target.value,
                e.target.selectionStart ?? e.target.value.length,
              );
            }}
            onClick={(e) => {
              const el = e.currentTarget;
              updateMentionFromInput(el.value, el.selectionStart ?? el.value.length);
            }}
            onKeyDown={(e) => {
              if (!mentionTrigger || mentionPeople.length === 0) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setMentionActive((i) => (i + 1) % mentionPeople.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setMentionActive((i) => (i - 1 + mentionPeople.length) % mentionPeople.length);
              } else if (e.key === "Enter" || e.key === "Tab") {
                const chosen = mentionPeople[mentionActive];
                if (chosen) {
                  e.preventDefault();
                  pickMention(chosen);
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                setMentionTrigger(null);
              }
            }}
            onBlur={() => {
              window.setTimeout(() => setMentionTrigger(null), 150);
            }}
            placeholder="Add a task… (type @ or @@ to pick a person, due:2026-12-30, #p1)"
            aria-label="New task"
            maxLength={500}
            className={cx(inputClass, "h-9 text-sm")}
          />
          {mentionTrigger && mentionPeople.length > 0 && (
            <div
              role="listbox"
              aria-label="Assign person"
              data-testid="task-mention-menu"
              className="absolute start-0 top-full z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-stone-200 bg-surface p-1 shadow-lg"
            >
              {mentionPeople.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={idx === mentionActive}
                  onMouseEnter={() => setMentionActive(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickMention(p);
                  }}
                  className={cx(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs",
                    idx === mentionActive ? "bg-brand-soft text-brand-strong" : "hover:bg-stone-50",
                  )}
                >
                  <span className="truncate font-medium text-stone-900">{p.label}</span>
                  <span className="truncate text-[11px] text-stone-500">{p.detail}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <select
          aria-label="Destination document"
          value={targetDocId}
          onChange={(e) => setTargetDocId(e.target.value)}
          className={cx(selectClass, "h-9 w-48 text-xs")}
        >
          <option value="daily">Today’s Daily Note</option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={adding || !newText.trim()}
          className={button("primary", "sm", "h-9 px-3.5")}
        >
          {adding ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Plus className="h-4 w-4" aria-hidden />
          )}
          Add task
        </button>
      </form>

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          {notice}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-stone-200 bg-surface p-0.5 text-xs">
          {(
            [
              { id: "open", label: `Open (${openCount})` },
              { id: "mine", label: `Mine (${mineCount})` },
              { id: "done", label: `Completed (${doneCount})` },
              { id: "all", label: `All (${tasks.length})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx(
                "cursor-pointer rounded-md px-3 py-1 font-medium transition-colors",
                filter === f.id
                  ? "bg-brand-soft text-brand-strong"
                  : "text-stone-600 hover:bg-stone-100",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter tasks, docs, @people, #tags…"
          aria-label="Filter tasks"
          className={cx(inputClass, "h-8 w-64 text-xs")}
        />
      </div>

      {grouped.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-stone-300 bg-surface/60 px-6 py-12 text-center">
          <CheckSquare className="h-6 w-6 text-stone-400" aria-hidden />
          <p className="text-sm font-medium text-stone-700">No matching tasks</p>
          <p className="text-xs text-stone-500">
            {filter === "mine"
              ? `Tag any task with @${(meName.split(/\s+/)[0] || "name").toLowerCase()} to assign it to yourself.`
              : "Add a task above, or write - [ ] checkboxes in any Markdown document."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {grouped.map(([docId, g]) => (
            <section
              key={docId}
              className="overflow-hidden rounded-xl border border-stone-200 bg-surface"
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 bg-stone-50/70 px-4 py-2.5">
                <FileText className="h-4 w-4 text-emerald-600" aria-hidden />
                <Link
                  href={`/d/${docId}`}
                  dir="auto"
                  className="text-sm font-semibold text-stone-900 hover:text-brand"
                >
                  {g.title}
                </Link>
                {g.tags.slice(0, 3).map((t) => (
                  <Badge key={t}>#{t}</Badge>
                ))}
              </div>
              <ul className="divide-y divide-stone-100">
                {g.items.map((item) => {
                  const overdue = !item.done && item.dueDate !== null && item.dueDate < today;
                  return (
                    <li
                      key={`${item.docId}:${item.index}`}
                      className="group/task flex items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-stone-50/70"
                    >
                      <input
                        type="checkbox"
                        checked={item.done}
                        disabled={!item.editable}
                        aria-label={`Mark "${item.text}" ${item.done ? "incomplete" : "complete"}`}
                        onChange={() => void toggle(item)}
                        className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-brand"
                      />
                      <Link
                        href={`/d/${item.docId}?task=${item.index}`}
                        className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm"
                      >
                        <span
                          dir="auto"
                          className={cx(
                            "min-w-0 flex-1 group-hover/task:text-brand",
                            item.done ? "text-stone-400 line-through" : "text-stone-800",
                          )}
                        >
                          {formatTaskDisplayText(item.text)}
                        </span>
                        {item.priority !== null && (
                          <span
                            className={cx(
                              "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                              item.priority === 1
                                ? "bg-red-100 text-red-700"
                                : item.priority === 2
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-stone-100 text-stone-600",
                            )}
                          >
                            P{item.priority}
                          </span>
                        )}
                        {item.dueDate && (
                          <span
                            className={cx(
                              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
                              overdue ? "bg-red-100 text-red-700" : "bg-stone-100 text-stone-600",
                            )}
                          >
                            <CalendarDays className="h-3 w-3" aria-hidden />
                            {item.dueDate}
                          </span>
                        )}
                        {item.assignees.map((a) => (
                          <span
                            key={a}
                            className="inline-flex items-center gap-1 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand-strong"
                          >
                            <User className="h-2.5 w-2.5" aria-hidden />@{a}
                          </span>
                        ))}
                        <ArrowUpRight
                          className="h-3.5 w-3.5 shrink-0 text-stone-400 opacity-0 transition-opacity group-hover/task:text-brand group-hover/task:opacity-100"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
