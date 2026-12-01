import { downloadBlob } from './download.ts';
import { db, type CommentEntry, type LineageEdge, type Photo, type Recipe, type Session } from '../db.ts';

/**
 * Backup file format. Images are stored as base64 "data:" URLs so the
 * whole backup is one plain JSON file you can open in any text editor.
 */
export const BACKUP_APP = 'bread-log';
export const BACKUP_VERSION = 1;

type PhotoJson = Omit<Photo, 'thumb'> & { thumb: string };
interface PhotoBlobJson { photoId: string; data: string }

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: number;
  includesPhotos: boolean;
  recipes: Recipe[];
  sessions: Session[];
  lineage: LineageEdge[];
  comments: CommentEntry[];
  photos: PhotoJson[];
  photoBlobs: PhotoBlobJson[];
}

export interface BackupCounts {
  recipes: number;
  sessions: number;
  lineage: number;
  comments: number;
  photos: number;
}

// ---------- Blob <-> data URL ----------

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('Invalid image data in backup');
  const [, mime, isBase64, payload] = match;
  if (!isBase64) return new Blob([decodeURIComponent(payload)], { type: mime });
  const bin = atob(payload);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}

// ---------- Export ----------

export async function buildBackup(includePhotos: boolean): Promise<BackupFile> {
  // Read everything in one transaction so the snapshot is consistent.
  const data = await db.transaction('r', [db.recipes, db.sessions, db.lineage, db.comments, db.photos, db.photoBlobs], async () => ({
    recipes: await db.recipes.toArray(),
    sessions: await db.sessions.toArray(),
    lineage: await db.lineage.toArray(),
    comments: await db.comments.toArray(),
    photos: includePhotos ? await db.photos.toArray() : [],
    photoBlobs: includePhotos ? await db.photoBlobs.toArray() : [],
  }));

  // Image conversion happens outside the transaction (it isn't a database call).
  const photos: PhotoJson[] = [];
  for (const p of data.photos) photos.push({ ...p, thumb: await blobToDataUrl(p.thumb) });
  const photoBlobs: PhotoBlobJson[] = [];
  for (const b of data.photoBlobs) photoBlobs.push({ photoId: b.photoId, data: await blobToDataUrl(b.data) });

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    includesPhotos: includePhotos,
    recipes: data.recipes,
    sessions: data.sessions,
    lineage: data.lineage,
    comments: data.comments,
    photos,
    photoBlobs,
  };
}

/** Builds the backup and makes the browser download it. */
export async function downloadBackup(includePhotos: boolean): Promise<BackupCounts> {
  const backup = await buildBackup(includePhotos);
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '');
  downloadBlob(blob, `bread-log-backup-${stamp}${includePhotos ? '' : '-no-photos'}.json`);
  localStorage.setItem('lastBackupAt', String(backup.exportedAt));
  return countsOf(backup);
}

// ---------- Import ----------

export function countsOf(b: Pick<BackupFile, keyof BackupCounts>): BackupCounts {
  return {
    recipes: b.recipes.length,
    sessions: b.sessions.length,
    lineage: b.lineage.length,
    comments: b.comments.length,
    photos: b.photos.length,
  };
}

/** Reads and checks a backup file. Throws a readable error if it isn't one. */
export async function readBackupFile(file: File): Promise<BackupFile> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const b = parsed as Partial<BackupFile>;
  if (b?.app !== BACKUP_APP) throw new Error('This is not a Bread log backup file.');
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of the app.');
  }
  for (const key of ['recipes', 'sessions', 'lineage', 'comments', 'photos', 'photoBlobs'] as const) {
    if (!Array.isArray(b[key])) throw new Error(`The backup is missing its “${key}” list.`);
  }
  return b as BackupFile;
}

/**
 * merge:   add everything from the backup; records with the same id are overwritten by the backup.
 * replace: delete everything in the app first, then load the backup.
 */
export async function importBackup(b: BackupFile, mode: 'merge' | 'replace'): Promise<BackupCounts> {
  // Decode images first: a transaction can't wait on non-database work.
  const photos: Photo[] = b.photos.map((p) => ({ ...p, thumb: dataUrlToBlob(p.thumb) }));
  const photoBlobs = b.photoBlobs.map((x) => ({ photoId: x.photoId, data: dataUrlToBlob(x.data) }));

  const tables = [db.recipes, db.sessions, db.lineage, db.comments, db.photos, db.photoBlobs];
  await db.transaction('rw', tables, async () => {
    if (mode === 'replace') await Promise.all(tables.map((t) => t.clear()));
    await db.recipes.bulkPut(b.recipes);
    await db.sessions.bulkPut(b.sessions);
    await db.lineage.bulkPut(b.lineage);
    await db.comments.bulkPut(b.comments);
    await db.photos.bulkPut(photos);
    await db.photoBlobs.bulkPut(photoBlobs);
  });
  return countsOf(b);
}

export async function currentCounts(): Promise<BackupCounts> {
  const [recipes, sessions, lineage, comments, photos] = await Promise.all([
    db.recipes.count(), db.sessions.count(), db.lineage.count(), db.comments.count(), db.photos.count(),
  ]);
  return { recipes, sessions, lineage, comments, photos };
}
