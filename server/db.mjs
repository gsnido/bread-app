// db.mjs — SQLite storage and password helpers shared by server.mjs and cli.mjs
import Database from 'better-sqlite3';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const DATA_DIR = process.env.DATA_DIR ?? './data';
export const BLOB_DIR = join(DATA_DIR, 'blobs');
mkdirSync(BLOB_DIR, { recursive: true });

export const db = new Database(join(DATA_DIR, 'bread.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY,
    username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash  TEXT NOT NULL,
    rev        INTEGER NOT NULL DEFAULT 0,   -- last change number handed out to this user
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tokens (
    token_hash TEXT PRIMARY KEY,             -- sha256 of the token; the token itself is never stored
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label      TEXT,
    created_at INTEGER NOT NULL,
    last_used  INTEGER NOT NULL
  );
  -- One row per synced record. data is the record as JSON; deleted rows are kept as tombstones.
  CREATE TABLE IF NOT EXISTS records (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tbl     TEXT NOT NULL,
    id      TEXT NOT NULL,
    data    TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    rev     INTEGER NOT NULL,
    PRIMARY KEY (user_id, tbl, id)
  );
  CREATE INDEX IF NOT EXISTS records_by_rev ON records(user_id, rev);
`);

// ---------- Passwords (scrypt, built into Node; no native add-ons needed) ----------

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const [, saltB64, hashB64] = stored.split('$');
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT);
  return timingSafeEqual(actual, expected);
}

// A dummy hash so unknown usernames take as long as wrong passwords.
export const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'));

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
