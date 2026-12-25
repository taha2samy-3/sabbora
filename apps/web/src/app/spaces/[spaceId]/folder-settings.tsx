"use client";
// Folder rules & style defaults dialog (collections.rules_md + collections.style_defaults).
import { Loader2, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { button, inputClass, selectClass } from "../../ui.tsx";

type StyleDefaults = {
  font?: "hand" | "normal" | "code";
  dir?: "auto" | "ltr" | "rtl";
  look?: "hand-drawn" | "clean";
  gridSize?: number;
  naming?: string;
};

type Props = {
  spaceId: string;
  folderId: string;
  folderName: string;
};

export function FolderSettingsButton({ spaceId, folderId, folderName }: Props) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rulesMd, setRulesMd] = useState("");
  const [inherited, setInherited] = useState("");
  const [style, setStyle] = useState<StyleDefaults>({});
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    setLoading(true);
    setFeedback(null);
    fetch(`/api/spaces/${spaceId}/folders/${folderId}/context`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed (${res.status})`);
        return (await res.json()) as {
          rules_md?: string;
          inherited_rules_md?: string;
          style_defaults?: StyleDefaults;
        };
      })
      .then((data) => {
        if (gone) return;
        setRulesMd(data.rules_md ?? "");
        setInherited(data.inherited_rules_md ?? "");
        setStyle(data.style_defaults ?? {});
      })
      .catch((e) => {
        if (!gone)
          setFeedback({ tone: "err", text: e instanceof Error ? e.message : "Load failed" });
      })
      .finally(() => {
        if (!gone) setLoading(false);
      });
    return () => {
      gone = true;
    };
  }, [open, spaceId, folderId]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const cleanStyle: StyleDefaults = {};
      if (style.font) cleanStyle.font = style.font;
      if (style.dir) cleanStyle.dir = style.dir;
      if (style.look) cleanStyle.look = style.look;
      if (style.gridSize && Number.isFinite(style.gridSize)) cleanStyle.gridSize = style.gridSize;
      if (style.naming?.trim()) cleanStyle.naming = style.naming.trim();

      const res = await fetch(`/api/spaces/${spaceId}/folders/${folderId}/context`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rulesMd, styleDefaults: cleanStyle }),
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      setFeedback({ tone: "ok", text: "Folder rules saved." });
    } catch (err) {
      setFeedback({ tone: "err", text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="folder-settings-button"
        className={button("secondary")}
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden />
        Folder rules
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <button
              type="button"
              aria-label="Close folder settings"
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 cursor-default bg-black/40 backdrop-blur-[1px]"
            />
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              onSubmit={(e) => void save(e)}
              className="relative z-10 flex max-h-[85vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-xl border border-stone-200 bg-surface p-6 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id={titleId} className="text-base font-semibold text-stone-900">
                    Folder rules · {folderName}
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Inherited by boards inside this folder and read by AI assistants over MCP.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                  className="rounded-md p-1 text-stone-500 hover:bg-stone-100"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>

              {loading ? (
                <div className="flex items-center justify-center py-8 text-sm text-stone-500">
                  <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden />
                  Loading settings…
                </div>
              ) : (
                <>
                  <label className="flex flex-col gap-1.5 text-sm">
                    <span className="text-xs font-medium text-stone-600">
                      Instructions &amp; rules (Markdown)
                    </span>
                    <textarea
                      dir="auto"
                      rows={5}
                      maxLength={20_000}
                      value={rulesMd}
                      onChange={(e) => setRulesMd(e.target.value)}
                      placeholder="e.g. Use clean style, Arabic RTL explanations, and group diagrams by service."
                      className="rounded-lg border border-stone-300 bg-surface p-2.5 text-sm text-stone-900 outline-none focus:border-brand focus:ring-3 focus:ring-brand/15"
                    />
                  </label>

                  {inherited && inherited !== rulesMd && (
                    <p className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600">
                      Parent rules apply when this folder has none.
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-stone-600">Look</span>
                      <select
                        value={style.look ?? ""}
                        onChange={(e) =>
                          setStyle((s) => ({
                            ...s,
                            look: (e.target.value || undefined) as StyleDefaults["look"],
                          }))
                        }
                        className={selectClass}
                      >
                        <option value="">Default</option>
                        <option value="hand-drawn">Hand-drawn</option>
                        <option value="clean">Clean</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-stone-600">Font</span>
                      <select
                        value={style.font ?? ""}
                        onChange={(e) =>
                          setStyle((s) => ({
                            ...s,
                            font: (e.target.value || undefined) as StyleDefaults["font"],
                          }))
                        }
                        className={selectClass}
                      >
                        <option value="">Default</option>
                        <option value="hand">Hand</option>
                        <option value="normal">Normal</option>
                        <option value="code">Code</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-stone-600">Text direction</span>
                      <select
                        value={style.dir ?? ""}
                        onChange={(e) =>
                          setStyle((s) => ({
                            ...s,
                            dir: (e.target.value || undefined) as StyleDefaults["dir"],
                          }))
                        }
                        className={selectClass}
                      >
                        <option value="">Auto</option>
                        <option value="rtl">RTL (Arabic)</option>
                        <option value="ltr">LTR</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-stone-600">Grid size (px)</span>
                      <input
                        type="number"
                        min={4}
                        max={200}
                        value={style.gridSize ?? ""}
                        onChange={(e) =>
                          setStyle((s) => ({
                            ...s,
                            gridSize: e.target.value ? Number(e.target.value) : undefined,
                          }))
                        }
                        placeholder="e.g. 20"
                        className={inputClass}
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1 text-sm">
                    <span className="text-xs font-medium text-stone-600">Naming convention</span>
                    <input
                      type="text"
                      maxLength={300}
                      value={style.naming ?? ""}
                      onChange={(e) => setStyle((s) => ({ ...s, naming: e.target.value }))}
                      placeholder="e.g. [Service] - Architecture v2"
                      className={inputClass}
                    />
                  </label>
                </>
              )}

              {feedback && (
                <p
                  role={feedback.tone === "err" ? "alert" : "status"}
                  className={`rounded-lg px-3 py-2 text-xs ${
                    feedback.tone === "err"
                      ? "bg-red-50 text-red-700"
                      : "bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {feedback.text}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className={button("secondary")}
                >
                  Close
                </button>
                <button type="submit" disabled={loading || saving} className={button("primary")}>
                  {saving ? "Saving…" : "Save rules"}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}
    </>
  );
}
