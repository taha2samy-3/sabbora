// Small pure helpers for the editor's autosave (unit tested in save-helpers.test.ts).

/** the persisted part of appState (background, grid), as compared for unsaved changes */
export function appStateSig(appState: Record<string, unknown>) {
  return `${appState.viewBackgroundColor}|${appState.gridSize}|${appState.gridModeEnabled}`;
}

/**
 * Did the elements both lists know change their relative order (a layer move)? Elements only
 * one side has (new or deleted) do not count. A layer move is saved as the full list.
 */
export function orderChanged(saved: readonly string[], now: readonly string[]) {
  const inNow = new Set(now);
  const inSaved = new Set(saved);
  const a = saved.filter((id) => inNow.has(id));
  const b = now.filter((id) => inSaved.has(id));
  return a.some((id, i) => id !== b[i]);
}
