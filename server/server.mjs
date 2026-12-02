// server.mjs — Bread log sync API.
// Listens on 127.0.0.1 only; Caddy in front of it handles HTTPS.
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BLOB_DIR, DUMMY_HASH, db, newToken, sha256, verifyPassword } from './db.mjs';

const PORT = Number(process.env.PORT ?? 8787);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'https://gsnido.github.io,http://localhost:5173')
  .split(',').map((s) => s.trim());

// Tables the app is allowed to sync. Anything else is rejected.
const TABLES = new Set(['recipes', 'sessions', 'photos', 'comments', 'lineage', 'photoBlobs']);
const MAX_BLOB_BYTES = 15 * 1024 * 1024;

const app = new Hono();

app.use('/api/*', cors({
  origin: (origin) => (ALLOWED_ORIGINS.includes(origin) ? origin : null),
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  maxAge: 86400,
}));

app.get('/api/health', (c) => c.json({ ok: true }));

// ---------- Login, with a simple per-IP brake on guessing ----------

const failures = new Map(); // ip -> { count, until }
// The proxy in front (Apache, nginx or Caddy) appends the real client IP as the LAST entry;
// earlier entries could have been sent by the client itself, so they are ignored.
const clientIp = (c) => c.req.header('x-forwarded-for')?.split(',').pop().trim() ?? 'local';

app.post('/api/login', bodyLimit({ maxSize: 10_000 }), async (c) => {
  const ip = clientIp(c);
  const f = failures.get(ip);
  if (f && f.until > Date.now()) return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);

  const { username, password, device } = await c.req.json().catch(() => ({}));
  if (typeof username !== 'string' || typeof password !== 'string') return c.json({ error: 'Missing username or password' }, 400);

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const ok = verifyPassword(password, user?.pass_hash ?? DUMMY_HASH) && !!user;
  if (!ok) {
    const count = (f?.count ?? 0) + 1;
    failures.set(ip, { count, until: count >= 5 ? Date.now() + 10 * 60_000 : 0 });
    return c.json({ error: 'Wrong username or password' }, 401);
  }
  failures.delete(ip);

  const token = newToken();
  const t = Date.now();
  db.prepare('INSERT INTO tokens (token_hash, user_id, label, created_at, last_used) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), user.id, typeof device === 'string' ? device.slice(0, 100) : null, t, t);
  return c.json({ token, username: user.username });
});

// ---------- Everything below needs "Authorization: Bearer <token>" ----------

const auth = async (c, next) => {
  const token = c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const row = token && db.prepare(
    'SELECT u.id, u.username FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?',
  ).get(sha256(token));
  if (!row) return c.json({ error: 'Not logged in' }, 401);
  db.prepare('UPDATE tokens SET last_used = ? WHERE token_hash = ?').run(Date.now(), sha256(token));
  c.set('user', row);
  c.set('tokenHash', sha256(token));
  await next();
};
app.use('/api/me', auth);
app.use('/api/logout', auth);
app.use('/api/sync/*', auth);
app.use('/api/blobs/*', auth);

app.get('/api/me', (c) => c.json({ username: c.get('user').username }));

app.post('/api/logout', (c) => {
  db.prepare('DELETE FROM tokens WHERE token_hash = ?').run(c.get('tokenHash'));
  return c.json({ ok: true });
});

// Give the next change number for a user (runs inside a transaction).
const bumpRev = db.prepare('UPDATE users SET rev = rev + 1 WHERE id = ? RETURNING rev');
const upsert = db.prepare(`
  INSERT INTO records (user_id, tbl, id, data, deleted, rev) VALUES (@user_id, @tbl, @id, @data, @deleted, @rev)
  ON CONFLICT (user_id, tbl, id) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, rev = excluded.rev
`);
const recordChange = (userId, tbl, id, data, deleted) =>
  upsert.run({ user_id: userId, tbl, id, data, deleted: deleted ? 1 : 0, rev: bumpRev.get(userId).rev });

// Push: [{ table, id, deleted, data }]. Last write wins, record by record.
app.post('/api/sync/push', bodyLimit({ maxSize: 20 * 1024 * 1024 }), async (c) => {
  const user = c.get('user');
  const { changes } = await c.req.json().catch(() => ({}));
  if (!Array.isArray(changes)) return c.json({ error: 'Expected { changes: [...] }' }, 400);
  for (const ch of changes) {
    if (!TABLES.has(ch?.table) || ch.table === 'photoBlobs' || typeof ch.id !== 'string' || !ch.id) {
      return c.json({ error: `Bad change: ${JSON.stringify(ch).slice(0, 200)}` }, 400);
    }
  }
  db.transaction(() => {
    for (const ch of changes) {
      recordChange(user.id, ch.table, ch.id, ch.deleted ? null : JSON.stringify(ch.data), ch.deleted);
    }
  })();
  return c.json({ ok: true, count: changes.length });
});

// Pull: everything that changed after change number `since`, oldest first.
app.get('/api/sync/pull', (c) => {
  const user = c.get('user');
  const since = Number(c.req.query('since') ?? 0) || 0;
  const limit = Math.min(Number(c.req.query('limit') ?? 200) || 200, 1000);
  const rows = db.prepare(
    'SELECT tbl, id, data, deleted, rev FROM records WHERE user_id = ? AND rev > ? ORDER BY rev LIMIT ?',
  ).all(user.id, since, limit + 1);
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  return c.json({
    changes: page.map((r) => ({ table: r.tbl, id: r.id, deleted: !!r.deleted, data: r.data ? JSON.parse(r.data) : null })),
    rev: page.length ? page[page.length - 1].rev : since,
    more,
  });
});

// ---------- Full-size photos, stored as files ----------

const blobPath = (userId, id) => join(BLOB_DIR, String(userId), id);
const validId = (id) => /^[A-Za-z0-9-]{1,64}$/.test(id);

app.put('/api/blobs/:id', bodyLimit({ maxSize: MAX_BLOB_BYTES }), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (!validId(id)) return c.json({ error: 'Bad id' }, 400);
  const bytes = Buffer.from(await c.req.arrayBuffer());
  const mime = c.req.header('content-type') ?? 'application/octet-stream';
  mkdirSync(join(BLOB_DIR, String(user.id)), { recursive: true });
  writeFileSync(blobPath(user.id, id), bytes);
  db.transaction(() => recordChange(user.id, 'photoBlobs', id, JSON.stringify({ mime, size: bytes.length }), false))();
  return c.json({ ok: true });
});

app.get('/api/blobs/:id', (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (!validId(id)) return c.json({ error: 'Bad id' }, 400);
  const meta = db.prepare("SELECT data FROM records WHERE user_id = ? AND tbl = 'photoBlobs' AND id = ? AND deleted = 0").get(user.id, id);
  const path = blobPath(user.id, id);
  if (!meta || !existsSync(path)) return c.json({ error: 'Not found' }, 404);
  return c.body(readFileSync(path), 200, {
    'Content-Type': JSON.parse(meta.data).mime,
    'Cache-Control': 'private, max-age=31536000, immutable',
  });
});

app.delete('/api/blobs/:id', (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (!validId(id)) return c.json({ error: 'Bad id' }, 400);
  rmSync(blobPath(user.id, id), { force: true });
  db.transaction(() => recordChange(user.id, 'photoBlobs', id, null, true))();
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () =>
  console.log(`bread-api listening on http://127.0.0.1:${PORT}`));
