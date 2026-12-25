"use client";
// Export / Import / Embed menu on a board (PPTX, PDF slides, .drawio, tokenized /embed/[token]).
import { Code2, Download, FileSliders, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { cx, iconButton, menuItem, menuPanel, Tip } from "../../ui.tsx";

export function BoardActionsMenu({
  sceneId,
  canEdit,
  canShare,
}: {
  sceneId: string;
  canEdit: boolean;
  canShare: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [embedSnippet, setEmbedSnippet] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const importDrawio = async (file: File) => {
    const xml = await file.text();
    const res = await fetch(`/api/scenes/${sceneId}/import/drawio`, {
      method: "POST",
      headers: { "content-type": "application/xml" },
      body: xml,
    });
    if (res.ok) {
      const out = (await res.json()) as { importedCount: number };
      setMsg(`Imported ${out.importedCount} shapes — reloading…`);
      window.setTimeout(() => window.location.reload(), 600);
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setMsg(err.error ?? "Import failed");
    }
  };

  const createEmbed = async () => {
    const res = await fetch("/api/embeds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sceneId, label: "External embed", expiresInDays: 90 }),
    });
    if (!res.ok) return;
    const out = (await res.json()) as { url: string };
    const abs = `${window.location.origin}${out.url}`;
    setEmbedSnippet(`<iframe src="${abs}" width="800" height="500" loading="lazy"></iframe>`);
  };

  return (
    <details className="group/menu relative">
      <summary
        data-testid="board-export-menu"
        className={cx(iconButton(false, "md"), "list-none [&::-webkit-details-marker]:hidden")}
        aria-label="Export, import, and embed"
      >
        <Tip label="Export PPTX / PDF / .drawio or embed" align="end">
          <span className="inline-flex h-9 w-9 items-center justify-center group-open/menu:[&_[role=tooltip]]:hidden">
            <Download className="h-[18px] w-[18px]" aria-hidden />
          </span>
        </Tip>
      </summary>
      <div className={cx(menuPanel, "w-64 gap-1 p-2")}>
        <a href={`/api/scenes/${sceneId}/export/pptx`} className={menuItem}>
          <FileSliders className="h-4 w-4 text-stone-500" aria-hidden />
          Export slides (.pptx)
        </a>
        <a
          href={`/s/${sceneId}/slides/print`}
          target="_blank"
          rel="noreferrer"
          className={menuItem}
        >
          <Download className="h-4 w-4 text-stone-500" aria-hidden />
          Export slides PDF
        </a>
        <a href={`/api/scenes/${sceneId}/export/drawio`} className={menuItem}>
          <Download className="h-4 w-4 text-stone-500" aria-hidden />
          Export .drawio XML
        </a>
        {canEdit && (
          <>
            <button type="button" onClick={() => fileRef.current?.click()} className={menuItem}>
              <Upload className="h-4 w-4 text-stone-500" aria-hidden />
              Import .drawio XML
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".drawio,.xml"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importDrawio(f);
              }}
            />
          </>
        )}
        {canShare && (
          <button type="button" onClick={() => void createEmbed()} className={menuItem}>
            <Code2 className="h-4 w-4 text-stone-500" aria-hidden />
            Create embed snippet
          </button>
        )}
        {embedSnippet && (
          <textarea
            readOnly
            rows={3}
            value={embedSnippet}
            aria-label="Embed iframe snippet"
            className="mt-1 w-full rounded border border-stone-200 bg-stone-50 p-1.5 font-mono text-[10px]"
          />
        )}
        {msg && <p className="px-2 py-1 text-[11px] text-stone-600">{msg}</p>}
      </div>
    </details>
  );
}
