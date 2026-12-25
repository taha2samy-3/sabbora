"use client";
// Cross-Doc Task Aggregation Hub (/tasks): filter open/completed tasks and check them off live.
import { CheckSquare, FileText, Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, cx, inputClass } from "../ui.tsx";

type TaskItem = {
  docId: string;
  docTitle: string;
  tags: string[];
  editable: boolean;
  index: number;
  done: boolean;
  text: string;
};

export function TasksView() {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"open" | "done" | "all">("open");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/tasks", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { tasks: TaskItem[] };
      setTasks(data.tasks ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (item: TaskItem) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.docId === item.docId && t.index === item.index ? { ...t, done: !t.done } : t,
      ),
    );
    const res = await fetch("/api/tasks/toggle", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ docId: item.docId, index: item.index }),
    });
    if (!res.ok) await load();
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter === "open" && t.done) return false;
      if (filter === "done" && !t.done) return false;
      if (!q) return true;
      return (
        t.text.toLowerCase().includes(q) ||
        t.docTitle.toLowerCase().includes(q) ||
        t.tags.some((tg) => tg.toLowerCase().includes(q))
      );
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-surface p-0.5 text-xs">
          {(
            [
              { id: "open", label: `Open (${openCount})` },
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
          placeholder="Filter tasks, docs, or tags…"
          aria-label="Filter tasks"
          className={cx(inputClass, "h-8 w-64 text-xs")}
        />
      </div>

      {grouped.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-stone-300 bg-surface/60 px-6 py-12 text-center">
          <CheckSquare className="h-6 w-6 text-stone-400" aria-hidden />
          <p className="text-sm font-medium text-stone-700">No matching tasks</p>
          <p className="text-xs text-stone-500">
            Add <code>- [ ]</code> checkboxes in any Markdown document or Daily Note.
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
                {g.items.map((item) => (
                  <li key={`${item.docId}:${item.index}`} className="px-4 py-2.5">
                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={item.done}
                        disabled={!item.editable}
                        onChange={() => void toggle(item)}
                        className="mt-0.5 h-4 w-4 accent-brand"
                      />
                      <span
                        dir="auto"
                        className={cx(
                          "min-w-0 flex-1",
                          item.done ? "text-stone-400 line-through" : "text-stone-800",
                        )}
                      >
                        {item.text || "(empty task)"}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
