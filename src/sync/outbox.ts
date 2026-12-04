// src/sync/outbox.ts — remembers every local change so it can be sent to the server later.
//
// This is a Dexie "DBCore middleware": it sits under every write the app makes
// (add, put, update, modify, delete, clear…) and, in the same IndexedDB
// transaction, writes a note to the `outbox` table: "recipes/<id> changed".
// Because it works at this low level, none of the existing code in db.ts
// needs to know that syncing exists.
import type { IndexableType, DBCore, DBCoreMutateRequest, DBCoreTable, DBCoreTransaction, Middleware } from 'dexie';

/** Tables that are copied to the server. photoBlobs (full-size photos) are uploaded as files. */
export const SYNCED_TABLES = ['recipes', 'sessions', 'photos', 'comments', 'lineage', 'photoBlobs'] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];
const isSynced = (name: string): name is SyncedTable => (SYNCED_TABLES as readonly string[]).includes(name);

export interface OutboxEntry {
  key: string; // `${table}/${id}`, so many edits of one record collapse into one entry
  table: SyncedTable;
  id: string;
  op: 'put' | 'delete';
  ts: number; // changes every time the record changes again
}

/** Record keys as strings. Lineage has a compound key [childId, parentId], stored as JSON. */
export const keyToId = (key: unknown): string => (typeof key === 'string' ? key : JSON.stringify(key));
export const idToKey = (table: SyncedTable, id: string): IndexableType => (table === 'lineage' ? JSON.parse(id) : id);

/** Writes made by the sync code itself carry this flag, so they don't go back into the outbox. */
const FROM_SYNC = Symbol('fromSync');
export function markFromSync(idbtrans: unknown) {
  (idbtrans as Record<symbol, boolean>)[FROM_SYNC] = true;
}
const isFromSync = (trans: DBCoreTransaction) => !!(trans as unknown as Record<symbol, boolean>)[FROM_SYNC];

let tick = 0;
const stamp = () => Date.now() * 1000 + (tick = (tick + 1) % 1000); // unique even within one millisecond

/** The sync code subscribes here to hear about local edits. */
const listeners = new Set<() => void>();
export function onLocalChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = () => listeners.forEach((fn) => fn());

export function outboxMiddleware(): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    name: 'outbox',
    create(down) {
      // Dexie also builds this stack while upgrading an older database, before the
      // outbox table exists. So look the table up only when it is actually used.
      const hasOutbox = () => down.schema.tables.some((t) => t.name === 'outbox');
      return {
        ...down,
        // Every read-write transaction that touches a synced table also gets the outbox table.
        transaction(stores, mode, options) {
          const widened = mode === 'readwrite' && stores.some(isSynced) && !stores.includes('outbox') && hasOutbox()
            ? [...stores, 'outbox']
            : stores;
          return down.transaction(widened, mode, options);
        },
        table(name) {
          const table = down.table(name);
          if (!isSynced(name) || !hasOutbox()) return table;
          return {
            ...table,
            async mutate(req: DBCoreMutateRequest) {
              if (isFromSync(req.trans)) return table.mutate(req);

              // For "clear()" we must find out which keys are about to disappear.
              let deletedKeys: unknown[] = [];
              if (req.type === 'delete') deletedKeys = req.keys;
              if (req.type === 'deleteRange') {
                const res = await table.query({ trans: req.trans, values: false, query: { index: table.schema.primaryKey, range: req.range } });
                deletedKeys = res.result;
              }

              const res = await table.mutate(req);

              const entries: OutboxEntry[] = [];
              const add = (key: unknown, op: OutboxEntry['op']) => {
                const id = keyToId(key);
                entries.push({ key: `${name}/${id}`, table: name, id, op, ts: stamp() });
              };
              if (req.type === 'add' || req.type === 'put') {
                const keys = res.results ?? req.keys ?? [];
                keys.forEach((k, i) => { if (!res.failures[i] && k !== undefined) add(k, 'put'); });
              } else {
                deletedKeys.forEach((k) => add(k, 'delete'));
              }
              if (entries.length) {
                await (down.table('outbox') as DBCoreTable).mutate({ type: 'put', trans: req.trans, values: entries });
                setTimeout(notify, 0);
              }
              return res;
            },
          };
        },
      };
    },
  };
}
