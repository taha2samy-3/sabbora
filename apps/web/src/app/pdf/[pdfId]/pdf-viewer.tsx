"use client";
import { Copy, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { button, cx, inputClass } from "../../ui.tsx";

type Annotation = {
  id: string;
  page: number;
  quote: string;
  note: string;
  color: string;
};

export function PdfViewer({
  pdfId,
  title,
  canComment,
}: {
  pdfId: string;
  title: string;
  canComment: boolean;
}) {
  const [page, setPage] = useState(1);
  const [quote, setQuote] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<Annotation[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const m = /^#page=(\d+)/.exec(window.location.hash);
    if (m?.[1]) setPage(Math.max(1, Number(m[1])));
    fetch(`/api/pdfs/${pdfId}/annotations`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { annotations: [] }))
      .then((d: { annotations: Annotation[] }) => setItems(d.annotations ?? []))
      .catch(() => undefined);
  }, [pdfId]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quote.trim() && !note.trim()) return;
    const res = await fetch(`/api/pdfs/${pdfId}/annotations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ page, quote, note, color: "amber" }),
    });
    if (!res.ok) return;
    const out = (await res.json()) as { id: string };
    setItems((prev) =>
      [...prev, { id: out.id, page, quote: quote.trim(), note: note.trim(), color: "amber" }].sort(
        (a, b) => a.page - b.page,
      ),
    );
    setQuote("");
    setNote("");
  };

  const copyCite = (a: Annotation) => {
    const cite = `${a.quote ? `> ${a.quote}\n\n` : ""}[${title} p.${a.page}](/pdf/${pdfId}#page=${a.page})`;
    void navigator.clipboard?.writeText(cite);
    setCopiedId(a.id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-0">
      <iframe
        title={title}
        src={`/api/pdfs/${pdfId}/file#page=${page}`}
        className="h-full min-w-0 flex-1 border-0 bg-stone-100"
      />
      <aside className="flex w-80 shrink-0 flex-col border-s border-stone-200 bg-surface">
        <div className="border-b border-stone-200 p-3">
          <h1 dir="auto" className="truncate text-sm font-semibold text-stone-900">
            {title}
          </h1>
          <label className="mt-2 flex items-center gap-2 text-xs text-stone-600">
            Page
            <input
              type="number"
              min={1}
              value={page}
              onChange={(e) => setPage(Math.max(1, Number(e.target.value) || 1))}
              className={cx(inputClass, "h-7 w-20 text-xs")}
            />
          </label>
        </div>

        {canComment && (
          <form onSubmit={(e) => void add(e)} className="space-y-2 border-b border-stone-200 p-3">
            <textarea
              dir="auto"
              rows={2}
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              placeholder="Passage quote…"
              aria-label="Highlight quote"
              className={cx(inputClass, "w-full text-xs")}
            />
            <input
              dir="auto"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note / explanation…"
              aria-label="Annotation note"
              className={cx(inputClass, "h-8 w-full text-xs")}
            />
            <button type="submit" className={button("primary", "sm", "w-full")}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Save citation (p.{page})
            </button>
          </form>
        )}

        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-xs">
          {items.map((a) => (
            <li
              key={a.id}
              data-testid="pdf-annotation"
              className="space-y-1 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5"
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setPage(a.page)}
                  className="cursor-pointer font-semibold text-brand hover:underline"
                >
                  Page {a.page}
                </button>
                <button
                  type="button"
                  onClick={() => copyCite(a)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-stone-600 hover:bg-stone-200"
                >
                  <Copy className="h-3 w-3" aria-hidden />
                  {copiedId === a.id ? "Copied" : "Cite"}
                </button>
              </div>
              {a.quote && (
                <blockquote dir="auto" className="border-s-2 border-amber-400 ps-2 text-stone-700">
                  {a.quote}
                </blockquote>
              )}
              {a.note && (
                <p dir="auto" className="text-stone-600">
                  {a.note}
                </p>
              )}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
