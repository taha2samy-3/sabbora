"use client";
// Obsidian-style graph settings panel: Filters · Groups · Display · Forces.
import { Play, Plus, Trash2, X } from "lucide-react";
import {
  type ColorGroup,
  DISPLAY_LIMITS,
  type DisplaySettings,
  FORCE_LIMITS,
  type ForceSettings,
} from "../../lib/graph-core.ts";
import { button, cx, inputClass } from "../ui.tsx";

const FORCE_FIELDS: { key: keyof ForceSettings; label: string; unit?: string }[] = [
  { key: "center", label: "Center force" },
  { key: "repel", label: "Repel force" },
  { key: "linkForce", label: "Link force" },
  { key: "linkDistance", label: "Link distance", unit: "px" },
];

const GROUP_COLORS = ["#e11d48", "#d97706", "#059669", "#0284c7", "#7c3aed", "#0d9488"];

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-stone-700">
      <span className="flex items-center justify-between">
        <span>{label}</span>
        <span className="tabular-nums text-stone-500">
          {step < 1 ? value.toFixed(2) : value}
          {unit ?? ""}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-brand"
      />
    </label>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-stone-700">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-brand"
      />
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details open className="group border-t border-stone-200 py-2.5 first:border-t-0">
      <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-stone-500 marker:text-stone-400">
        {title}
      </summary>
      <div className="mt-2.5 flex flex-col gap-3">{children}</div>
    </details>
  );
}

export function GraphSettingsPanel({
  forces,
  display,
  groups,
  orphansOnly,
  onForce,
  onDisplay,
  onGroups,
  onOrphansOnly,
  onAnimate,
  onReset,
  onClose,
}: {
  forces: ForceSettings;
  display: DisplaySettings;
  groups: ColorGroup[];
  orphansOnly: boolean;
  onForce: (key: keyof ForceSettings, value: number) => void;
  onDisplay: (next: Partial<DisplaySettings>) => void;
  onGroups: (next: ColorGroup[]) => void;
  onOrphansOnly: (v: boolean) => void;
  onAnimate: () => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const setGroup = (i: number, patch: Partial<ColorGroup>) =>
    onGroups(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  return (
    <section
      id="graph-settings-panel"
      aria-label="Graph settings"
      className="absolute end-4 top-4 flex max-h-[calc(100%-2rem)] w-72 flex-col rounded-xl border border-stone-200 bg-surface shadow-xl"
    >
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <h2 className="text-sm font-semibold text-stone-900">Graph settings</h2>
        <button
          type="button"
          aria-label="Close graph settings"
          onClick={onClose}
          className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto px-4 pb-3">
        <Section title="Filters">
          <Toggle
            label="Tags as nodes"
            checked={display.showTags}
            onChange={(v) => onDisplay({ showTags: v })}
          />
          <Toggle label="Orphans only" checked={orphansOnly} onChange={onOrphansOnly} />
        </Section>

        <Section title="Groups">
          {groups.length === 0 && (
            <p className="text-[11px] leading-snug text-stone-500">
              Colour nodes by query: <code>#tag</code>, <code>kind:doc</code>,{" "}
              <code>status:draft</code> or title text. First match wins.
            </p>
          )}
          {groups.map((g, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: groups are an ordered list edited in place
            <div key={i} className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label={`Group ${i + 1} colour`}
                value={g.color}
                onChange={(e) => setGroup(i, { color: e.target.value })}
                className="h-7 w-7 shrink-0 cursor-pointer rounded border border-stone-300 bg-transparent p-0.5"
              />
              <input
                value={g.query}
                aria-label={`Group ${i + 1} query`}
                placeholder="#tag or text"
                onChange={(e) => setGroup(i, { query: e.target.value })}
                className={cx(inputClass, "h-7 min-w-0 flex-1 px-2 text-xs")}
              />
              <button
                type="button"
                aria-label={`Remove group ${i + 1}`}
                onClick={() => onGroups(groups.filter((_, j) => j !== i))}
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          ))}
          {groups.length < 20 && (
            <button
              type="button"
              onClick={() =>
                onGroups([
                  ...groups,
                  {
                    query: "",
                    color: GROUP_COLORS[groups.length % GROUP_COLORS.length] ?? "#e11d48",
                  },
                ])
              }
              className={button("secondary", "sm", "h-7 gap-1 text-xs")}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              New group
            </button>
          )}
        </Section>

        <Section title="Display">
          <Toggle
            label="Arrows"
            checked={display.arrows}
            onChange={(v) => onDisplay({ arrows: v })}
          />
          <Slider
            label="Text fade threshold"
            value={display.textFade}
            {...DISPLAY_LIMITS.textFade}
            onChange={(v) => onDisplay({ textFade: v })}
          />
          <Slider
            label="Node size"
            value={forces.nodeSize}
            {...FORCE_LIMITS.nodeSize}
            unit="×"
            onChange={(v) => onForce("nodeSize", v)}
          />
          <Slider
            label="Link thickness"
            value={display.linkThickness}
            {...DISPLAY_LIMITS.linkThickness}
            unit="×"
            onChange={(v) => onDisplay({ linkThickness: v })}
          />
          <button
            type="button"
            onClick={onAnimate}
            className={button("secondary", "sm", "h-7 gap-1 text-xs")}
          >
            <Play className="h-3.5 w-3.5" aria-hidden />
            Animate
          </button>
        </Section>

        <Section title="Forces">
          {FORCE_FIELDS.map(({ key, label, unit }) => (
            <Slider
              key={key}
              label={label}
              value={forces[key]}
              {...FORCE_LIMITS[key]}
              unit={unit}
              onChange={(v) => onForce(key, v)}
            />
          ))}
          <p className="text-[11px] leading-snug text-stone-500">
            Drag any node to pull it apart; linked notes follow. Double-click (or Ctrl-click) a node
            to open it.
          </p>
        </Section>

        <button
          type="button"
          onClick={onReset}
          className={button("ghost", "sm", "mt-1 w-full text-xs")}
        >
          Restore defaults
        </button>
      </div>
    </section>
  );
}
