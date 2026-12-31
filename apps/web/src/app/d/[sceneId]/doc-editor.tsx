"use client";
// Full-page Markdown Doc Editor (Edit | Split | Read) on the unified scenes table (ADR 0045).
import { MarkdownEditor } from "@sabbora/rich-blocks/editor";
import type { LinkCompleter } from "@sabbora/rich-blocks/link-complete";
import type { Role } from "@sabbora/shared";
import { canEdit as roleCanEdit } from "@sabbora/shared";
import {
  ArrowLeft,
  BookmarkPlus,
  ChevronRight,
  CloudCheck,
  Columns2,
  Eye,
  FileCode2,
  ListTree,
  Loader2,
  MonitorPlay,
  Scissors,
  Share2,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countWords, extractHeadings } from "../../../lib/doc-core.ts";
import { useTheme } from "../../../lib/theme.ts";
import { BookmarkButton } from "../../bookmark-button.tsx";
import { CommandSearch } from "../../command-search.tsx";
import { LocalGraphWidget } from "../../s/[sceneId]/local-graph.tsx";
import { ShareButton } from "../../share/share-dialog.tsx";
import { button, cx, iconButton, inputClass, selectSmClass, Tip } from "../../ui.tsx";
import { DocLinksWidget } from "./doc-links-widget.tsx";
import { DocPreview } from "./doc-preview.tsx";
import { SmartRelatedWidget } from "./related-widget.tsx";
import { VoiceNoteButton } from "./voice-note-button.tsx";

type ViewMode = "edit" | "split" | "read";
type SaveState = "saved" | "unsaved" | "saving" | "conflict" | "error" | "readonly";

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

type Props = {
  sceneId: string;
  spaceId: string;
  initialTitle: string;
  initialMd: string;
  initialProperties: Record<string, unknown>;
  initialVersion: number;
  role: Role;
  canShare: boolean;
  backHref: string;
  crumbs: { label: string; href: string }[];
};

const STATUS_OPTS = ["", "draft", "in-review", "accepted", "deprecated"];

export function DocEditor({
  sceneId,
  spaceId,
  initialTitle,
  initialMd,
  initialProperties,
  initialVersion,
  role,
  canShare,
  backHref,
  crumbs,
}: Props) {
  const canEdit = roleCanEdit(role);
  const { dark } = useTheme();
  const [title, setTitle] = useState(initialTitle);
  const [md, setMd] = useState(initialMd);
  const counts = useMemo(() => countWords(md), [md]);
  const [properties, setProperties] = useState<Record<string, unknown>>(initialProperties);
  const [tagsDraft, setTagsDraft] = useState(
    Array.isArray(initialProperties.tags) ? initialProperties.tags.map(String).join(", ") : "",
  );
  const [aliasesDraft, setAliasesDraft] = useState(
    Array.isArray(initialProperties.aliases)
      ? initialProperties.aliases.map(String).join(", ")
      : "",
  );
  const [mode, setMode] = useState<ViewMode>(canEdit ? "split" : "read");
  const [showProps, setShowProps] = useState(true);
  const [showToc, setShowToc] = useState(true);
  const [status, setStatus] = useState<SaveState>(canEdit ? "saved" : "readonly");
  const docDir: "auto" | "rtl" | "ltr" =
    properties.dir === "rtl" || properties.dir === "ltr" ? properties.dir : "auto";
  const versionRef = useRef(initialVersion);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRef = useRef({ title, md, properties });
  latestRef.current = { title, md, properties };

  const headings = useMemo(() => extractHeadings(md), [md]);

  const save = useCallback(
    async (checkpoint = false) => {
      if (!canEdit) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      setStatus("saving");
      const snap = latestRef.current;
      try {
        const res = await fetch(`/api/docs/${sceneId}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: snap.title.trim() || "Untitled doc",
            docMd: snap.md,
            properties: snap.properties,
            expectedVersion: versionRef.current,
            saveCheckpoint: checkpoint,
          }),
        });
        if (res.status === 409) {
          setStatus("conflict");
          return;
        }
        if (!res.ok) throw new Error(`Save failed (${res.status})`);
        const data = (await res.json()) as { version: number };
        versionRef.current = data.version;
        dirtyRef.current = false;
        setStatus("saved");
      } catch {
        setStatus("error");
      }
    },
    [canEdit, sceneId],
  );

  const scheduleSave = useCallback(() => {
    if (!canEdit) return;
    dirtyRef.current = true;
    setStatus("unsaved");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void save(false), 800);
  }, [canEdit, save]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const updateProp = (key: string, val: unknown) => {
    setProperties((p) => {
      const next = { ...p };
      if (val === "" || val === undefined) delete next[key];
      else next[key] = val;
      return next;
    });
    scheduleSave();
  };

  return (
    <div className="flex h-dvh flex-col bg-surface text-stone-900">
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-stone-200 bg-surface ps-3 pe-4 text-[15px]">
        <Tip label="Back to boards" align="start">
          <Link
            href={backHref}
            className={iconButton(false, "md", "text-stone-500 hover:text-stone-900")}
            aria-label="Back"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </Link>
        </Tip>
        <nav className="flex min-w-0 flex-1 items-center gap-1" aria-label="Breadcrumb">
          {crumbs.map((c) => (
            <span key={c.href} className="hidden items-center gap-1 text-stone-500 sm:flex">
              <Link
                href={c.href}
                className="truncate rounded-md px-2 py-1 hover:bg-stone-100 hover:text-stone-900"
              >
                {c.label}
              </Link>
              <ChevronRight className="h-4 w-4 text-stone-400" aria-hidden />
            </span>
          ))}
          {canEdit ? (
            <input
              dir="auto"
              value={title}
              maxLength={200}
              aria-label="Document title"
              onChange={(e) => {
                setTitle(e.target.value);
                scheduleSave();
              }}
              className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 font-semibold text-stone-900 outline-none hover:bg-stone-100 focus:bg-stone-50 focus:ring-2 focus:ring-brand/30"
            />
          ) : (
            <span dir="auto" className="truncate px-2 font-semibold text-stone-900">
              {title}
            </span>
          )}
        </nav>

        {/* Word count (Obsidian status bar) */}
        <span
          className="hidden shrink-0 text-xs tabular-nums text-stone-500 lg:inline"
          data-testid="doc-word-count"
          title={`${counts.characters.toLocaleString()} characters`}
        >
          {counts.words.toLocaleString()} {counts.words === 1 ? "word" : "words"}
        </span>

        {/* Save status */}
        {status !== "readonly" && (
          <span className="flex shrink-0 items-center gap-1.5 text-sm text-stone-500" role="status">
            {status === "saved" && (
              <CloudCheck className="h-[18px] w-[18px] text-emerald-600" aria-hidden />
            )}
            {status === "saving" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {status === "unsaved" && (
              <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
            )}
            {(status === "error" || status === "conflict") && (
              <TriangleAlert className="h-4 w-4 text-red-600" aria-hidden />
            )}
            <span className="hidden md:inline">
              {status === "saved"
                ? "Saved"
                : status === "saving"
                  ? "Saving…"
                  : status === "unsaved"
                    ? "Unsaved"
                    : status === "conflict"
                      ? "Conflict"
                      : "Save failed"}
            </span>
          </span>
        )}
        {status === "conflict" && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={button("secondary", "sm")}
          >
            Reload
          </button>
        )}

        {/* Mode switch */}
        {canEdit && (
          <div className="hidden rounded-lg border border-stone-200 p-0.5 sm:flex">
            {(
              [
                { id: "edit", label: "Edit", Icon: FileCode2 },
                { id: "split", label: "Split", Icon: Columns2 },
                { id: "read", label: "Read", Icon: Eye },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={mode === opt.id}
                onClick={() => setMode(opt.id)}
                className={cx(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium",
                  mode === opt.id
                    ? "bg-brand-soft text-brand-strong"
                    : "text-stone-600 hover:bg-stone-100",
                )}
              >
                <opt.Icon className="h-4 w-4" aria-hidden />
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {canEdit && (
          <VoiceNoteButton
            sceneId={sceneId}
            onUploaded={(url) => {
              setMd((prev) => `${prev.trimEnd()}\n\n[Voice note](${url})\n`);
              scheduleSave();
            }}
          />
        )}
        <Tip label="Present as Markdown slides" align="end">
          <Link
            href={`/d/${sceneId}/slides`}
            className={iconButton(false, "md")}
            aria-label="Present slides"
          >
            <MonitorPlay className="h-[18px] w-[18px]" aria-hidden />
          </Link>
        </Tip>
        {canEdit && (
          <Tip label="Save checkpoint snapshot" align="end">
            <button
              type="button"
              onClick={() => void save(true)}
              className={iconButton(false, "md")}
              aria-label="Save checkpoint"
            >
              <BookmarkPlus className="h-[18px] w-[18px]" aria-hidden />
            </button>
          </Tip>
        )}
        <Tip label="Toggle properties bar" align="end">
          <button
            type="button"
            onClick={() => setShowProps((v) => !v)}
            aria-pressed={showProps}
            className={iconButton(showProps, "md")}
            aria-label="Toggle properties"
          >
            <SlidersHorizontal className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </Tip>
        <BookmarkButton
          kind="doc"
          targetId={sceneId}
          label={title}
          spaceId={spaceId}
          className="h-9 w-9 [&_svg]:h-[18px] [&_svg]:w-[18px]"
        />
        <Tip label="Toggle outline & links" align="end">
          <button
            type="button"
            onClick={() => setShowToc((v) => !v)}
            aria-pressed={showToc}
            className={iconButton(showToc, "md")}
            aria-label="Toggle outline"
          >
            <ListTree className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </Tip>
        <CommandSearch compact />
        {canShare && (
          <ShareButton
            target={{ kind: "scene", id: sceneId }}
            icon={<Share2 className="h-4 w-4" aria-hidden />}
            className={button("primary", "md")}
          />
        )}
      </header>

      {/* Obsidian-style Properties Bar */}
      {showProps && (
        <div
          data-testid="doc-properties-bar"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-stone-200 bg-stone-50/70 px-4 py-2 text-xs text-stone-600"
        >
          <label className="inline-flex items-center gap-1.5">
            <span className="font-medium text-stone-500">Status</span>
            <select
              disabled={!canEdit}
              value={String(properties.status ?? "")}
              onChange={(e) => updateProp("status", e.target.value)}
              className={cx(selectSmClass, "border-stone-200 bg-surface")}
            >
              {STATUS_OPTS.map((opt) => (
                <option key={opt || "none"} value={opt}>
                  {opt || "None"}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="font-medium text-stone-500">Service</span>
            <input
              disabled={!canEdit}
              value={String(properties.service ?? "")}
              placeholder="e.g. auth-gateway"
              onChange={(e) => updateProp("service", e.target.value)}
              className={cx(inputClass, "h-7 w-36 px-2 text-xs")}
            />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="font-medium text-stone-500">Tags</span>
            <input
              disabled={!canEdit}
              value={tagsDraft}
              placeholder="keycloak, envoy, bff"
              onChange={(e) => {
                setTagsDraft(e.target.value);
                const arr = e.target.value
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                updateProp("tags", arr.length ? arr : undefined);
              }}
              className={cx(inputClass, "h-7 w-48 px-2 text-xs")}
            />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="font-medium text-stone-500">Aliases</span>
            <input
              disabled={!canEdit}
              data-testid="doc-aliases-input"
              value={aliasesDraft}
              placeholder="BFF, الوسيط"
              onChange={(e) => {
                setAliasesDraft(e.target.value);
                const arr = e.target.value
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                updateProp("aliases", arr.length ? arr : undefined);
              }}
              className={cx(inputClass, "h-7 w-40 px-2 text-xs")}
            />
          </label>
          <fieldset
            className="ms-auto inline-flex items-center gap-1.5 border-0 p-0"
            aria-label="Text direction"
          >
            <span className="font-medium text-stone-500">Direction</span>
            <div className="inline-flex rounded-md border border-stone-200 bg-surface p-0.5">
              {(["auto", "rtl", "ltr"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={!canEdit}
                  data-testid={`doc-dir-${d}`}
                  aria-pressed={docDir === d}
                  onClick={() => updateProp("dir", d === "auto" ? undefined : d)}
                  className={cx(
                    "cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium uppercase transition-colors disabled:opacity-50",
                    docDir === d
                      ? "bg-brand-soft text-brand-strong"
                      : "text-stone-600 hover:bg-stone-100",
                  )}
                >
                  {d}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-0 flex-1">
        {(mode === "edit" || mode === "split") && canEdit && (
          <div
            dir={docDir === "auto" ? undefined : docDir}
            className={cx(
              "min-h-0 min-w-0 overflow-y-auto border-stone-200 bg-surface",
              mode === "split" ? "w-1/2 border-e" : "w-full",
            )}
          >
            <MarkdownEditor
              value={md}
              onChange={(next) => {
                setMd(next);
                scheduleSave();
              }}
              onDone={() => void save(false)}
              onBlur={() => {
                if (dirtyRef.current) void save(false);
              }}
              complete={completeLinks}
              slashCommands
              fullHeight
              minRows={24}
            />
          </div>
        )}

        {(mode === "read" || mode === "split") && (
          <div
            className={cx(
              "min-h-0 min-w-0 overflow-y-auto bg-canvas/40",
              mode === "split" ? "w-1/2" : "flex-1",
            )}
          >
            <DocPreview
              sceneId={sceneId}
              md={md}
              canEdit={canEdit}
              dark={dark}
              dir={docDir}
              onChangeMd={(next) => {
                setMd(next);
                scheduleSave();
              }}
            />
          </div>
        )}

        {/* Auto-generated Heading Outline / ToC */}
        {showToc && headings.length > 0 && (
          <aside
            aria-label="Table of contents"
            className="hidden w-56 shrink-0 overflow-y-auto border-s border-stone-200 bg-surface p-3 lg:block"
          >
            <p className="mb-2 text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
              On this page
            </p>
            <ul className="flex flex-col gap-1 text-xs">
              {headings.map((h) => (
                <li
                  key={h.slug}
                  className="group/h flex items-center gap-1"
                  style={{ paddingInlineStart: `${(h.level - 1) * 10}px` }}
                >
                  <a
                    dir="auto"
                    href={`#${h.slug}`}
                    className="min-w-0 flex-1 truncate rounded px-1.5 py-1 text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  >
                    {h.text}
                  </a>
                  {canEdit && h.level === 2 && (
                    <button
                      type="button"
                      title="Extract section to new doc"
                      aria-label={`Extract ${h.text} to new doc`}
                      onClick={async () => {
                        const res = await fetch(`/api/docs/${sceneId}/extract`, {
                          method: "POST",
                          headers: { "content-type": "application/json" },
                          body: JSON.stringify({
                            heading: h.text,
                            expectedVersion: versionRef.current,
                          }),
                        });
                        if (res.status === 409) {
                          setStatus("conflict");
                          return;
                        }
                        if (res.ok) {
                          const out = (await res.json()) as {
                            parentDocMd: string;
                            parentVersion: number;
                          };
                          versionRef.current = out.parentVersion;
                          dirtyRef.current = false;
                          setStatus("saved");
                          setMd(out.parentDocMd);
                        }
                      }}
                      className="inline-flex shrink-0 cursor-pointer rounded p-1 text-stone-400 opacity-50 transition-opacity hover:bg-stone-100 hover:text-brand hover:opacity-100 group-hover/h:opacity-100 focus-visible:opacity-100"
                    >
                      <Scissors className="h-3 w-3" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <DocLinksWidget sceneId={sceneId} />
            <LocalGraphWidget sceneId={sceneId} />
            <SmartRelatedWidget sceneId={sceneId} />
          </aside>
        )}
      </div>
    </div>
  );
}
