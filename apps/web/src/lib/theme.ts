"use client";
// Light, dark or follow the system: one choice per browser, shared by the pages and the
// board (Excalidraw's own toggle writes here too). Applied before first paint by
// THEME_SCRIPT in the root layout, so there is no flash.
import { useCallback, useEffect, useState } from "react";

export type ThemePref = "light" | "dark" | "system";

import { THEME_KEY as KEY } from "./theme-script.ts";

const EVENT = "sab-theme";

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}
const systemDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
const isDark = (p: ThemePref) => p === "dark" || (p === "system" && systemDark());

function apply(p: ThemePref) {
  document.documentElement.classList.toggle("dark", isDark(p));
}

export function setThemePref(p: ThemePref) {
  try {
    if (p === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
  } catch {}
  apply(p);
  window.dispatchEvent(new Event(EVENT));
}

/** The current choice and whether the page is dark now; follows other tabs and the OS. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>("system");
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const sync = () => {
      const p = readPref();
      apply(p);
      setPref(p);
      setDark(isDark(p));
    };
    sync();
    const mq = matchMedia("(prefers-color-scheme: dark)");
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    mq.addEventListener("change", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
      mq.removeEventListener("change", sync);
    };
  }, []);
  return { pref, dark, setPref: useCallback((p: ThemePref) => setThemePref(p), []) };
}
