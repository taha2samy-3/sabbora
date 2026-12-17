"use client";
import { Monitor, Moon, Sun } from "lucide-react";
import { type ThemePref, useTheme } from "../lib/theme.ts";
import { cx } from "./ui.tsx";

const OPTIONS: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/** Light / Dark / System, as a segmented control (account menu). */
export function ThemeToggle() {
  const { pref, setPref } = useTheme();
  return (
    <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
      <span className="text-sm text-stone-700">Theme</span>
      <fieldset aria-label="Theme" className="flex rounded-lg border-0 bg-stone-100 p-0.5">
        {OPTIONS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={pref === value}
            aria-label={label}
            title={label}
            onClick={() => setPref(value)}
            className={cx(
              "flex h-7 w-8 items-center justify-center rounded-md transition-colors",
              pref === value
                ? "bg-surface text-stone-900 shadow-xs"
                : "text-stone-500 hover:text-stone-900",
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
          </button>
        ))}
      </fieldset>
    </div>
  );
}
