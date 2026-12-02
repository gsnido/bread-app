import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { getSyncState, login, logout, subscribeSync, syncNow, type SyncStatus } from '../sync/sync.ts';
import { dateTimeFmt } from '../lib/format.ts';

const statusText: Record<SyncStatus, string> = {
  'logged-out': 'Not logged in. Data stays on this device only.',
  idle: 'Synced.',
  syncing: 'Syncing…',
  offline: 'Offline. Changes are kept here and sent when you are back online.',
  error: 'Sync failed; it will try again.',
  'needs-login': 'Please log in again to resume syncing.',
};

export default function AccountPage() {
  const s = useSyncExternalStore(subscribeSync, getSyncState);
  const [username, setUsername] = useState(s.username ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loggedIn = s.status !== 'logged-out' && s.status !== 'needs-login';

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const handleLogin = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await login(username.trim(), password);
      setPassword('');
    });
  };

  const handleLogout = (wipe: boolean) =>
    run(async () => {
      if (wipe && !confirm('Delete all bread data from THIS device? The copy on the server is kept.')) return;
      await logout(wipe);
    });

  return (
    <section className="editor">
      <h1>Account</h1>
      <p>{statusText[s.status]}</p>
      <p className="muted small">
        {s.pending > 0 && `${s.pending} change${s.pending === 1 ? '' : 's'} waiting to upload. `}
        {s.lastSyncAt && `Last synced ${dateTimeFmt.format(s.lastSyncAt)}.`}
      </p>
      {(error ?? s.error) && <p className="error small">{error ?? s.error}</p>}

      {loggedIn ? (
        <>
          <p>Logged in as <strong>{s.username}</strong>.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => run(syncNow)} disabled={busy || s.status === 'syncing'}>Sync now</button>
            <button type="button" onClick={() => handleLogout(false)} disabled={busy}>Log out</button>
            <button type="button" className="danger" onClick={() => handleLogout(true)} disabled={busy}>Log out and remove data here</button>
          </div>
        </>
      ) : (
        <form onSubmit={handleLogin}>
          <label className="field">
            <span>Username</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
          </div>
          <p className="muted small">
            After logging in, everything already on this device is uploaded and merged with your other devices.
          </p>
        </form>
      )}
    </section>
  );
}
