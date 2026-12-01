import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  countsOf,
  currentCounts,
  downloadBackup,
  importBackup,
  readBackupFile,
  type BackupCounts,
  type BackupFile,
} from '../lib/backup.ts';
import { dateTimeFmt } from '../lib/format.ts';

const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const countsText = (c: BackupCounts) =>
  [n(c.recipes, 'recipe'), n(c.sessions, 'bake'), n(c.photos, 'photo'), n(c.comments, 'comment'), n(c.lineage, 'lineage link')].join(', ');

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default function BackupPage() {
  const counts = useLiveQuery(currentCounts, []);
  const [includePhotos, setIncludePhotos] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; backup: BackupFile } | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState(() => Number(localStorage.getItem('lastBackupAt')) || null);
  const [storage, setStorage] = useState<{ usage?: number; quota?: number; persisted?: boolean }>({});

  useEffect(() => {
    void (async () => {
      const est = await navigator.storage?.estimate?.();
      const persisted = await navigator.storage?.persisted?.();
      setStorage({ usage: est?.usage, quota: est?.quota, persisted });
    })();
  }, [counts]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const handleExport = () =>
    run(async () => {
      const c = await downloadBackup(includePhotos);
      setLastBackupAt(Date.now());
      setMessage(`Backup downloaded: ${countsText(c)}.`);
    });

  const handlePick = (file: File | undefined) =>
    file && run(async () => setPending({ file, backup: await readBackupFile(file) }));

  const handleImport = (mode: 'merge' | 'replace') =>
    pending && run(async () => {
      if (mode === 'replace' && !confirm('Replace ALL data in the app with this backup? Anything not in the backup will be lost.')) return;
      const c = await importBackup(pending.backup, mode);
      setPending(null);
      setMessage(`Imported ${countsText(c)}.`);
    });

  return (
    <section className="editor">
      <h1>Backup</h1>
      <p className="muted small">
        Your data lives only in this browser. Download a backup regularly, and before clearing browser data
        or switching devices.
      </p>

      <h2>In this app</h2>
      <p>{counts ? countsText(counts) : 'Counting…'}</p>
      <p className="muted small">
        {storage.usage !== undefined && `Using ${mb(storage.usage)}${storage.quota ? ` of ${mb(storage.quota)} available` : ''}. `}
        {storage.persisted === true && 'The browser has agreed to keep this data. '}
        {storage.persisted === false && 'The browser may clear this data if storage runs low. '}
        {lastBackupAt ? `Last backup: ${dateTimeFmt.format(lastBackupAt)}.` : 'No backup made from this browser yet.'}
      </p>

      <h2>Export</h2>
      <label className="check">
        <input type="checkbox" checked={includePhotos} onChange={(e) => setIncludePhotos(e.target.checked)} />
        Include photos (larger file)
      </label>
      <div className="actions">
        <button type="button" className="primary" onClick={handleExport} disabled={busy}>Download backup</button>
      </div>

      <h2>Import</h2>
      <label className="button">
        Choose backup file…
        <input type="file" accept="application/json,.json" hidden disabled={busy}
          onChange={(e) => { handlePick(e.target.files?.[0]); e.target.value = ''; }} />
      </label>

      {pending && (
        <div className="variant-box">
          <p className="small">
            <strong>{pending.file.name}</strong><br />
            Made {dateTimeFmt.format(pending.backup.exportedAt)} · contains {countsText(countsOf(pending.backup))}
            {!pending.backup.includesPhotos && ' (photos were not included)'}.
          </p>
          <p className="small muted">
            Merge keeps what's already here and adds the backup; records that exist in both are replaced by the
            backup's version. Replace deletes everything here first.
          </p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => handleImport('merge')} disabled={busy}>Merge</button>
            <button type="button" className="danger" onClick={() => handleImport('replace')} disabled={busy}>Replace all</button>
            <button type="button" onClick={() => setPending(null)} disabled={busy}>Cancel</button>
          </div>
        </div>
      )}

      {busy && <p className="muted small">Working…</p>}
      {message && <p className="small ok">{message}</p>}
      {error && <p className="error small">{error}</p>}
    </section>
  );
}
