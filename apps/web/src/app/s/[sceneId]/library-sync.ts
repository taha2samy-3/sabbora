"use client";
// Keeps the editor's Library panel in step with the person's library on the server (ADR 0041):
// load on open, save changes (merged on the server, so items the AI added meanwhile stay),
// pick up changes from other tabs or the AI on focus and every 20 s, and install libraries the
// catalog sends back with #addLibrary=<url> (downloaded by our server, never by the browser).
import type { ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, useState } from "react";

type Api = ExcalidrawImperativeAPI;
const SAVE_DELAY_MS = 800;
const POLL_MS = 20_000;

const sigOf = (
  items: readonly { id: string; elements: readonly { version?: number }[]; name?: string }[],
) =>
  items
    .map((i) => `${i.id}:${i.name ?? ""}:${i.elements.map((e) => e.version ?? 0).join(".")}`)
    .join("|");

export function useLibrarySync(api: Api | null) {
  const loaded = useRef(false);
  const baseIds = useRef<string[]>([]);
  const version = useRef(0);
  const syncedSig = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<LibraryItems | null>(null);
  /** the items as the panel shows them, and the library each came from: for the search box */
  const [items, setItems] = useState<LibraryItems>([]);
  const [sources, setSources] = useState<Record<string, string>>({});

  /** show the server's items without sending them back */
  const apply = useCallback(
    (items: LibraryItems, v: number, from?: Record<string, string>) => {
      if (!api) return;
      setItems(items);
      if (from) setSources(from);
      baseIds.current = items.map((i) => i.id);
      version.current = v;
      syncedSig.current = sigOf(items);
      void api.updateLibrary({ libraryItems: items, merge: false });
    },
    [api],
  );

  const save = useCallback(async () => {
    const items = pending.current;
    pending.current = null;
    if (!items) return;
    const res = await fetch("/api/library", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items, baseIds: baseIds.current }),
    }).catch(() => null);
    if (!res?.ok) {
      if (res && res.status !== 400)
        api?.setToast({ message: "Couldn't save the library", closable: true, duration: 4000 });
      return;
    }
    const body = (await res.json()) as { items: LibraryItems; version: number };
    // the server merged in items added elsewhere: show them too
    if (sigOf(body.items) !== sigOf(items)) apply(body.items, body.version);
    else {
      baseIds.current = body.items.map((i) => i.id);
      version.current = body.version;
      syncedSig.current = sigOf(body.items);
    }
  }, [api, apply]);

  const refresh = useCallback(async () => {
    if (!loaded.current || pending.current) return;
    const res = await fetch(`/api/library?since=${version.current}`).catch(() => null);
    if (!res?.ok) return;
    const body = (await res.json()) as {
      unchanged?: boolean;
      items?: LibraryItems;
      version: number;
      sources?: Record<string, string>;
    };
    if (!body.unchanged && body.items && !pending.current)
      apply(body.items, body.version, body.sources);
  }, [apply]);

  const install = useCallback(
    async (url: string) => {
      if (!api) return;
      api.setToast({ message: "Adding the library…", duration: 3000 });
      const res = await fetch("/api/library/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      }).catch(() => null);
      const body = res
        ? ((await res.json().catch(() => ({}))) as {
            name?: string;
            added?: number;
            items?: LibraryItems;
            version?: number;
            error?: string;
          })
        : { error: "network error" };
      if (!res?.ok || !body.items) {
        api.setToast({
          message: `Couldn't add the library: ${body.error ?? res?.status}`,
          closable: true,
          duration: 6000,
        });
        return;
      }
      apply(body.items, body.version ?? version.current);
      void fetch("/api/library")
        .then((r) => (r.ok ? (r.json() as Promise<{ sources?: Record<string, string> }>) : null))
        .then((b) => b?.sources && setSources(b.sources))
        .catch(() => {});
      api.setToast({ message: `Added ${body.name}: ${body.added} new items`, duration: 4000 });
      api.updateScene({ appState: { openSidebar: { name: "default", tab: "library" } } as never });
    },
    [api, apply],
  );

  // load once the editor is ready; handle #addLibrary from the catalog
  useEffect(() => {
    if (!api) return;
    let gone = false;
    const fromHash = () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const url = hash.get("addLibrary");
      if (!url) return;
      history.replaceState(null, "", window.location.pathname + window.location.search);
      void install(url);
    };
    fetch("/api/library")
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{
              items: LibraryItems;
              version: number;
              sources?: Record<string, string>;
            }>)
          : null,
      )
      .then((body) => {
        if (gone || !body) return;
        apply(body.items, body.version, body.sources);
        loaded.current = true;
        fromHash();
      })
      .catch(() => {});
    const onFocus = () => void refresh();
    const poll = setInterval(() => void refresh(), POLL_MS);
    window.addEventListener("focus", onFocus);
    window.addEventListener("hashchange", fromHash);
    return () => {
      gone = true;
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("hashchange", fromHash);
      if (timer.current) clearTimeout(timer.current);
      void save();
    };
  }, [api, apply, install, refresh, save]);

  /** Excalidraw's onLibraryChange: save the panel's items shortly after a change */
  const onLibraryChange = useCallback(
    (items: LibraryItems) => {
      setItems(items);
      if (!loaded.current || sigOf(items) === syncedSig.current) return;
      pending.current = items;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
    },
    [save],
  );
  return { onLibraryChange, items, sources };
}
