// Offline IndexedDB autosave queue with in-memory fallback for Node/Vitest (Phase 4B).
// Queues failed PUT /api/scenes/[id] saves while offline and replays them when connectivity returns.

export type QueuedSave = {
  id: string;
  sceneId: string;
  payload: Record<string, unknown>;
  createdAt: number;
};

const DB_NAME = "sabbora-offline";
const STORE = "saves";
const memQueue: QueuedSave[] = [];

function hasIdb(): boolean {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueSave(
  sceneId: string,
  payload: Record<string, unknown>,
): Promise<QueuedSave> {
  const item: QueuedSave = {
    id: `${sceneId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    sceneId,
    payload,
    createdAt: Date.now(),
  };
  if (!hasIdb()) {
    memQueue.push(item);
    return item;
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return item;
}

export async function listQueuedSaves(sceneId?: string): Promise<QueuedSave[]> {
  if (!hasIdb()) {
    return memQueue
      .filter((i) => !sceneId || i.sceneId === sceneId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  const db = await openDb();
  const rows = await new Promise<QueuedSave[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as QueuedSave[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows
    .filter((i) => !sceneId || i.sceneId === sceneId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

async function removeSave(id: string): Promise<void> {
  if (!hasIdb()) {
    const idx = memQueue.findIndex((i) => i.id === id);
    if (idx !== -1) memQueue.splice(idx, 1);
    return;
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function flushQueuedSaves(
  sceneId: string,
  send: (item: QueuedSave) => Promise<boolean>,
): Promise<{ sent: number; remaining: number }> {
  const items = await listQueuedSaves(sceneId);
  let sent = 0;
  for (const item of items) {
    const ok = await send(item);
    if (!ok) break;
    await removeSave(item.id);
    sent++;
  }
  const rest = await listQueuedSaves(sceneId);
  return { sent, remaining: rest.length };
}
