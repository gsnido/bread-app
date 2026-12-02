// src/sync/sync.ts — login, logout and two-way sync with the Bread log server.
//
// How a sync round works:
//   1. push: send every record listed in the outbox (newest version from IndexedDB)
//   2. pull: fetch everything that changed on the server since our last pull
//   3. fetch any full-size photos this device doesn't have yet
// The app keeps working offline; the outbox simply grows until the next sync.
import { db, type Photo } from '../db.ts';
import { SYNCED_TABLES, idToKey, markFromSync, onLocalChange, type OutboxEntry, type SyncedTable } from './outbox.ts';

// ---------- Settings kept in localStorage ----------

const LS = { token: 'sync.token', user: 'sync.username', rev: 'sync.rev', last: 'sync.lastSyncAt', api: 'sync.apiUrl' };

/** Set VITE_API_URL in .env.production, e.g. https://bread-api.example.com */
export const apiUrl = (): string =>
  (localStorage.getItem(LS.api) ?? import.meta.env?.VITE_API_URL ?? '').replace(/\/$/, '');

// ---------- Status, for the UI ----------

export type SyncStatus = 'logged-out' | 'idle' | 'syncing' | 'offline' | 'error' | 'needs-login';
export interface SyncState {
  status: SyncStatus;
  username: string | null;
  lastSyncAt: number | null;
  pending: number; // local changes not yet uploaded
  error: string | null;
}

let state: SyncState = {
  status: localStorage.getItem(LS.token) ? 'idle' : 'logged-out',
  username: localStorage.getItem(LS.user),
  lastSyncAt: Number(localStorage.getItem(LS.last)) || null,
  pending: 0,
  error: null,
};
const subscribers = new Set<() => void>();
const setState = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch };
  subscribers.forEach((fn) => fn());
};
export const getSyncState = () => state;
export function subscribeSync(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
const refreshPending = async () => setState({ pending: await db.outbox.count() });

// ---------- HTTP ----------

class AuthError extends Error {}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem(LS.token);
  const res = await fetch(apiUrl() + path, {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  if (res.status === 401 && path !== '/api/login') throw new AuthError('Your login has expired. Please log in again.');
  if (!res.ok && res.status !== 404) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Server error ${res.status}`);
  }
  return res;
}
const postJson = (path: string, body: unknown) =>
  api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ---------- Blobs <-> base64 (photo thumbnails travel inside the JSON) ----------

async function blobToBase64(blob: Blob): Promise<{ mime: string; b64: string }> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mime: blob.type, b64: btoa(bin) };
}
function base64ToBlob({ mime, b64 }: { mime: string; b64: string }): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

// ---------- Login / logout ----------

export async function login(username: string, password: string): Promise<void> {
  if (!apiUrl()) throw new Error('No server address configured (VITE_API_URL).');
  const res = await postJson('/api/login', { username, password, device: navigator.userAgent });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? 'Login failed');
  localStorage.setItem(LS.token, body.token);
  localStorage.setItem(LS.user, body.username);
  localStorage.setItem(LS.rev, '0'); // download everything once
  setState({ status: 'idle', username: body.username, error: null });
  await queueEverything(); // upload what this device already has
  await syncNow();
}

/** Log out. With wipe=true, also delete this device's copy (the server copy stays). */
export async function logout(wipe: boolean): Promise<void> {
  await postJson('/api/logout', {}).catch(() => {}); // fine if offline
  for (const k of [LS.token, LS.rev, LS.last]) localStorage.removeItem(k);
  if (wipe) {
    await db.transaction('rw', [...SYNCED_TABLES, 'outbox'], async (tx) => {
      markFromSync(tx.idbtrans);
      await Promise.all([...SYNCED_TABLES, 'outbox'].map((t) => db.table(t).clear()));
    });
  }
  setState({ status: 'logged-out', lastSyncAt: null, error: null });
  await refreshPending();
}

/** Put every local record in the outbox, e.g. data that existed before the first login. */
async function queueEverything(): Promise<void> {
  await db.transaction('rw', [...SYNCED_TABLES, 'outbox'], async () => {
    let ts = Date.now() * 1000;
    for (const table of SYNCED_TABLES) {
      const keys = await db.table(table).toCollection().primaryKeys();
      const entries: OutboxEntry[] = keys.map((k) => {
        const id = typeof k === 'string' ? k : JSON.stringify(k);
        return { key: `${table}/${id}`, table, id, op: 'put', ts: ts++ };
      });
      await db.outbox.bulkPut(entries);
    }
  });
}

// ---------- Sync ----------

let running: Promise<void> | null = null;
let again = false;

/** Run one sync round now (or right after the one that is already running). */
export function syncNow(): Promise<void> {
  if (!localStorage.getItem(LS.token)) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again);
  })().finally(() => (running = null));
  return running;
}

async function syncOnce(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setState({ status: 'offline' });
    return refreshPending();
  }
  setState({ status: 'syncing', error: null });
  try {
    await push();
    await pull();
    await downloadMissingPhotos();
    const t = Date.now();
    localStorage.setItem(LS.last, String(t));
    setState({ status: 'idle', lastSyncAt: t });
  } catch (e) {
    if (e instanceof AuthError) {
      localStorage.removeItem(LS.token);
      setState({ status: 'needs-login', error: e.message });
    } else if (e instanceof TypeError) {
      setState({ status: 'offline', error: null }); // fetch() failed: no network or server down
    } else {
      setState({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  } finally {
    await refreshPending();
  }
}

async function push(): Promise<void> {
  for (let round = 0; round < 1000; round++) {
    const batch = await db.outbox.orderBy('ts').limit(50).toArray();
    if (batch.length === 0) return;

    const changes: { table: SyncedTable; id: string; deleted: boolean; data?: unknown }[] = [];
    for (const e of batch) {
      const record = e.op === 'put' ? await db.table(e.table).get(idToKey(e.table, e.id)) : undefined;
      if (e.table === 'photoBlobs') {
        // Full-size photos go up one by one as raw files.
        if (record) await api(`/api/blobs/${e.id}`, { method: 'PUT', headers: { 'Content-Type': record.data.type }, body: record.data });
        else await api(`/api/blobs/${e.id}`, { method: 'DELETE' });
      } else if (!record) {
        changes.push({ table: e.table, id: e.id, deleted: true });
      } else if (e.table === 'photos') {
        changes.push({ table: e.table, id: e.id, deleted: false, data: { ...record, thumb: await blobToBase64(record.thumb) } });
      } else {
        changes.push({ table: e.table, id: e.id, deleted: false, data: record });
      }
    }
    if (changes.length) await postJson('/api/sync/push', { changes });

    // Remove what we sent, unless the record was edited again in the meantime.
    await db.transaction('rw', db.outbox, async () => {
      for (const e of batch) {
        const current = await db.outbox.get(e.key);
        if (current?.ts === e.ts) await db.outbox.delete(e.key);
      }
    });
  }
}

interface PulledChange { table: SyncedTable; id: string; deleted: boolean; data: Record<string, unknown> | null }

async function pull(): Promise<void> {
  for (let round = 0; round < 10000; round++) {
    const since = Number(localStorage.getItem(LS.rev)) || 0;
    const res = await api(`/api/sync/pull?since=${since}&limit=200`);
    const page: { changes: PulledChange[]; rev: number; more: boolean } = await res.json();

    await db.transaction('rw', [...SYNCED_TABLES, 'outbox'], async (tx) => {
      markFromSync(tx.idbtrans); // these writes must not go back into the outbox
      for (const ch of page.changes) {
        // A local edit that is still waiting to be uploaded wins over the server copy.
        if (await db.outbox.get(`${ch.table}/${ch.id}`)) continue;
        const table = db.table(ch.table);
        const key = idToKey(ch.table, ch.id);
        if (ch.deleted) await table.delete(key);
        else if (ch.table === 'photoBlobs') continue; // downloaded separately below
        else if (ch.table === 'photos') {
          const p = ch.data as unknown as Omit<Photo, 'thumb'> & { thumb: { mime: string; b64: string } };
          await table.put({ ...p, thumb: base64ToBlob(p.thumb) });
        } else await table.put(ch.data);
      }
    });
    localStorage.setItem(LS.rev, String(page.rev));
    if (!page.more) return;
  }
}

async function downloadMissingPhotos(): Promise<void> {
  const photoIds = (await db.photos.toCollection().primaryKeys()) as string[];
  const have = new Set((await db.photoBlobs.toCollection().primaryKeys()) as string[]);
  for (const id of photoIds.filter((x) => !have.has(x))) {
    const res = await api(`/api/blobs/${id}`);
    if (res.status === 404) continue; // not uploaded yet by the other device
    const data = await res.blob();
    await db.transaction('rw', db.photoBlobs, db.photos, async (tx) => {
      markFromSync(tx.idbtrans);
      if (await db.photos.get(id)) await db.photoBlobs.put({ photoId: id, data });
    });
  }
}

// ---------- Automatic syncing ----------

/** Call once at start-up. Syncs now, when the network returns, when the app is reopened, and after edits. */
export function startAutoSync(): void {
  let debounce: ReturnType<typeof setTimeout> | undefined;
  onLocalChange(() => {
    void refreshPending();
    clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(), 3000);
  });
  window.addEventListener('online', () => void syncNow());
  window.addEventListener('offline', () => setState({ status: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow();
  }, 60_000);
  void refreshPending();
  void syncNow();
}

