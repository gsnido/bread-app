// src/db.ts — local database for the bread app (Dexie / IndexedDB)
import Dexie, { type EntityTable, type Table } from 'dexie';
import { outboxMiddleware, type OutboxEntry } from './sync/outbox.ts';

// ---------- Types ----------

export type IngredientKind = 'flour' | 'liquid' | 'salt' | 'leaven' | 'other';

export interface Ingredient {
  id: string;
  name: string;
  grams: number;
  kind: IngredientKind;
  /** Leaven only: water as % of the leaven's own flour. Missing = 100%. */
  hydrationPct?: number;
}

export const DEFAULT_LEAVEN_HYDRATION = 100;

export interface Step {
  id: string;
  text: string;
  durationMin?: number;
}

export interface Recipe {
  id: string;
  name: string;
  description?: string; // one line, shown under the name in the list
  notes?: string;
  ingredients: Ingredient[]; // array order = display order
  steps: Step[];
  ovenTempC?: number;
  bakeMin?: number;
  originSessionId?: string; // set when the recipe was created from a session
  createdAt: number; // Unix ms
  updatedAt: number;
  deletedAt?: number; // soft delete keeps the lineage tree intact
}

export interface SessionEvent {
  id: string;
  ts: number;
  label: string; // "mixed", "folded", "shaped", "into oven"...
  note?: string;
}

export interface Session {
  id: string;
  recipeId?: string; // undefined = blank session
  name: string;
  startedAt: number;
  endedAt?: number;
  ingredients: Ingredient[]; // snapshot, editable during the bake
  steps: Step[];
  events: SessionEvent[];
  ovenTempC?: number;
  bakeMin?: number;
  roomTempC?: number;
  doughTempC?: number;
  rating?: number; // 1–5
  crumbNotes?: string;
  crustNotes?: string;
  notes?: string;
}

/** Every photo and comment belongs to exactly one recipe or one session. */
export type Owner = { recipeId: string } | { sessionId: string };

export interface Photo {
  id: string;
  recipeId?: string;
  sessionId?: string;
  eventId?: string; // optional link to a session event
  createdAt: number;
  mime: string;
  width: number;
  height: number;
  caption?: string;
  isCover: 0 | 1; // numbers, because IndexedDB can't index booleans
  thumb: Blob; // small version for lists
}

/** Full-size image, kept apart so lists don't load big blobs. */
export interface PhotoBlob {
  photoId: string;
  data: Blob;
}

export interface CommentEntry {
  id: string;
  recipeId?: string;
  sessionId?: string;
  createdAt: number;
  updatedAt: number;
  body: string;
}

export type LineageRelation = 'variant' | 'scaled' | 'merged' | 'inspired_by';

export interface LineageEdge {
  childId: string;
  parentId: string;
  relation: LineageRelation;
  changeNote?: string;
  createdAt: number;
}

// ---------- Database ----------

export const db = new Dexie('bread-app') as Dexie & {
  recipes: EntityTable<Recipe, 'id'>;
  sessions: EntityTable<Session, 'id'>;
  photos: EntityTable<Photo, 'id'>;
  photoBlobs: EntityTable<PhotoBlob, 'photoId'>;
  comments: EntityTable<CommentEntry, 'id'>;
  lineage: Table<LineageEdge, [string, string]>;
  outbox: EntityTable<OutboxEntry, 'key'>;
};

// Notes every local change in the outbox table, for the sync code (src/sync/).
db.use(outboxMiddleware());

// Only indexed fields are listed; other fields are stored anyway.
// To change the schema later, add db.version(2) — never edit version(1).
db.version(1).stores({
  recipes: 'id, name, updatedAt, originSessionId',
  sessions: 'id, recipeId, startedAt',
  photos: 'id, recipeId, sessionId, eventId, createdAt',
  photoBlobs: 'photoId',
  comments: 'id, recipeId, sessionId, createdAt',
  lineage: '[childId+parentId], childId, parentId',
});

// Version 2: cloud sync. The outbox lists records changed since the last upload.
db.version(2).stores({
  outbox: 'key, ts',
});

// ---------- Small helpers ----------

const uid = () => crypto.randomUUID();
const now = () => Date.now();

const cloneIngredients = (xs: Ingredient[]): Ingredient[] => xs.map((x) => ({ ...x, id: uid() }));
const cloneSteps = (xs: Step[]): Step[] => xs.map((x) => ({ ...x, id: uid() }));

function ownerKey(owner: Owner): ['recipeId' | 'sessionId', string] {
  return 'recipeId' in owner ? ['recipeId', owner.recipeId] : ['sessionId', owner.sessionId];
}

export const newIngredient = (name = '', grams = 0, kind: IngredientKind = 'other'): Ingredient => ({
  id: uid(), name, grams, kind,
  ...(kind === 'leaven' ? { hydrationPct: DEFAULT_LEAVEN_HYDRATION } : {}),
});
export const newStep = (text = '', durationMin?: number): Step => ({ id: uid(), text, durationMin });

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistentStorage(): Promise<boolean> {
  return (await navigator.storage?.persist?.()) ?? false;
}

// ---------- Recipes ----------

type RecipeFields = Omit<Recipe, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>;

export async function createRecipe(
  input: { name: string } & Partial<RecipeFields>,
): Promise<string> {
  const t = now();
  const recipe: Recipe = { ingredients: [], steps: [], ...input, id: uid(), createdAt: t, updatedAt: t };
  await db.recipes.add(recipe);
  return recipe.id;
}

/** "Save": edit in place. */
export async function updateRecipe(id: string, changes: Partial<RecipeFields>): Promise<void> {
  await db.recipes.update(id, { ...changes, updatedAt: now() });
}

/** "Save as variant": new recipe + lineage edge. Photos and comments are not copied. */
export async function saveAsVariant(
  parentId: string,
  changes: Partial<RecipeFields> = {},
  opts: { relation?: LineageRelation; changeNote?: string } = {},
): Promise<string> {
  return db.transaction('rw', db.recipes, db.lineage, async () => {
    const parent = await db.recipes.get(parentId);
    if (!parent) throw new Error('Parent recipe not found');
    const t = now();
    const child: Recipe = {
      ...parent,
      ...changes,
      id: uid(),
      ingredients: cloneIngredients(changes.ingredients ?? parent.ingredients),
      steps: cloneSteps(changes.steps ?? parent.steps),
      originSessionId: undefined,
      createdAt: t,
      updatedAt: t,
      deletedAt: undefined,
    };
    await db.recipes.add(child);
    await db.lineage.add({
      childId: child.id,
      parentId,
      relation: opts.relation ?? 'variant',
      changeNote: opts.changeNote,
      createdAt: t,
    });
    return child.id;
  });
}

/** Add an extra parent (e.g. for a 'merged' recipe). Refuses edges that would create a cycle. */
export async function addParent(
  childId: string,
  parentId: string,
  relation: LineageRelation = 'merged',
  changeNote?: string,
): Promise<void> {
  if (childId === parentId) throw new Error('A recipe cannot be its own parent');
  await db.transaction('rw', db.lineage, async () => {
    const descendants = await getDescendants(childId);
    if (descendants.has(parentId)) throw new Error('That link would create a cycle');
    await db.lineage.put({ childId, parentId, relation, changeNote, createdAt: now() });
  });
}

export async function softDeleteRecipe(id: string): Promise<void> {
  await db.recipes.update(id, { deletedAt: now(), updatedAt: now() });
}

export async function restoreRecipe(id: string): Promise<void> {
  await db.recipes.update(id, { deletedAt: undefined, updatedAt: now() });
}

export function listRecipes(): Promise<Recipe[]> {
  return db.recipes.orderBy('updatedAt').reverse().filter((r) => !r.deletedAt).toArray();
}

// ---------- Lineage queries ----------

/** Breadth-first walk. Returns id -> depth (shortest distance), excluding the start recipe. */
async function walk(startId: string, direction: 'up' | 'down'): Promise<Map<string, number>> {
  const depth = new Map<string, number>([[startId, 0]]);
  let frontier = [startId];
  while (frontier.length > 0) {
    const edges = await db.lineage
      .where(direction === 'up' ? 'childId' : 'parentId')
      .anyOf(frontier)
      .toArray();
    const next: string[] = [];
    for (const e of edges) {
      const [from, to] = direction === 'up' ? [e.childId, e.parentId] : [e.parentId, e.childId];
      if (!depth.has(to)) {
        depth.set(to, depth.get(from)! + 1);
        next.push(to);
      }
    }
    frontier = next;
  }
  depth.delete(startId);
  return depth;
}

export const getAncestors = (id: string) => walk(id, 'up');
export const getDescendants = (id: string) => walk(id, 'down');

/** Whole tree as nodes + edges, ready for D3/Graphviz later. Includes soft-deleted recipes. */
export async function getLineageGraph() {
  const [nodes, edges] = await Promise.all([db.recipes.toArray(), db.lineage.toArray()]);
  return { nodes, edges };
}

// ---------- Sessions ----------

export async function startSessionFromRecipe(recipeId: string): Promise<string> {
  const r = await db.recipes.get(recipeId);
  if (!r) throw new Error('Recipe not found');
  const session: Session = {
    id: uid(),
    recipeId,
    name: r.name,
    startedAt: now(),
    ingredients: cloneIngredients(r.ingredients),
    steps: cloneSteps(r.steps),
    events: [],
    ovenTempC: r.ovenTempC,
    bakeMin: r.bakeMin,
  };
  await db.sessions.add(session);
  return session.id;
}

export async function startBlankSession(name = 'Untitled bake'): Promise<string> {
  const session: Session = {
    id: uid(), name, startedAt: now(), ingredients: [], steps: [], events: [],
  };
  await db.sessions.add(session);
  return session.id;
}

type SessionFields = Omit<Session, 'id' | 'recipeId' | 'startedAt' | 'events'>;

export async function updateSession(id: string, changes: Partial<SessionFields>): Promise<void> {
  if (changes.rating !== undefined && (changes.rating < 1 || changes.rating > 5)) {
    throw new Error('Rating must be between 1 and 5');
  }
  await db.sessions.update(id, changes);
}

/** The "stamp now" button: logs an event with the current time. */
export async function addEvent(sessionId: string, label: string, note?: string): Promise<string> {
  const ev: SessionEvent = { id: uid(), ts: now(), label, note };
  await db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    await db.sessions.update(sessionId, { events: [...s.events, ev] });
  });
  return ev.id;
}

export async function updateEvent(
  sessionId: string,
  eventId: string,
  patch: Partial<Omit<SessionEvent, 'id'>>,
): Promise<void> {
  await db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    await db.sessions.update(sessionId, {
      events: s.events.map((e) => (e.id === eventId ? { ...e, ...patch } : e)),
    });
  });
}

export async function deleteEvent(sessionId: string, eventId: string): Promise<void> {
  await db.transaction('rw', db.sessions, db.photos, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    await db.sessions.update(sessionId, { events: s.events.filter((e) => e.id !== eventId) });
    // Photos linked to this event stay, but lose the link.
    await db.photos.where('eventId').equals(eventId).modify({ eventId: undefined });
  });
}

export async function reopenSession(id: string): Promise<void> {
  await db.sessions.update(id, { endedAt: undefined });
}

export async function finishSession(id: string, result: Partial<SessionFields> = {}): Promise<void> {
  await updateSession(id, { ...result, endedAt: now() });
}

export function listSessions(): Promise<Session[]> {
  return db.sessions.orderBy('startedAt').reverse().toArray();
}

/**
 * Turn a session into a recipe. If the session started from a recipe,
 * the new recipe becomes its variant; a blank session gives a new root.
 */
export async function saveSessionAsRecipe(sessionId: string, name?: string): Promise<string> {
  return db.transaction('rw', db.sessions, db.recipes, db.lineage, async () => {
    const s = await db.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    const t = now();
    const recipe: Recipe = {
      id: uid(),
      name: name ?? s.name,
      ingredients: cloneIngredients(s.ingredients),
      steps: cloneSteps(s.steps),
      ovenTempC: s.ovenTempC,
      bakeMin: s.bakeMin,
      originSessionId: s.id,
      createdAt: t,
      updatedAt: t,
    };
    await db.recipes.add(recipe);
    if (s.recipeId && (await db.recipes.get(s.recipeId))) {
      await db.lineage.add({
        childId: recipe.id,
        parentId: s.recipeId,
        relation: 'variant',
        changeNote: 'Created from a baking session',
        createdAt: t,
      });
    }
    return recipe.id;
  });
}

/** Hard delete of a session and everything attached to it (IndexedDB has no cascades). */
export async function deleteSession(id: string): Promise<void> {
  await db.transaction('rw', [db.sessions, db.photos, db.photoBlobs, db.comments, db.recipes], async () => {
    const photoIds = (await db.photos.where('sessionId').equals(id).primaryKeys()) as string[];
    await db.photoBlobs.bulkDelete(photoIds);
    await db.photos.bulkDelete(photoIds);
    await db.comments.where('sessionId').equals(id).delete();
    await db.recipes.where('originSessionId').equals(id).modify({ originSessionId: undefined });
    await db.sessions.delete(id);
  });
}

// ---------- Comments ----------

export async function addComment(owner: Owner, body: string): Promise<string> {
  const t = now();
  const c: CommentEntry = { id: uid(), ...owner, body, createdAt: t, updatedAt: t };
  await db.comments.add(c);
  return c.id;
}

export async function editComment(id: string, body: string): Promise<void> {
  await db.comments.update(id, { body, updatedAt: now() });
}

export async function deleteComment(id: string): Promise<void> {
  await db.comments.delete(id);
}

export function listComments(owner: Owner): Promise<CommentEntry[]> {
  const [field, value] = ownerKey(owner);
  return db.comments.where(field).equals(value).sortBy('createdAt');
}

// ---------- Photos ----------

async function resizeImage(file: Blob, maxEdge: number, quality: number) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const width = Math.round(bmp.width * scale);
  const height = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))), 'image/jpeg', quality),
  );
  return { blob, width, height };
}

/** Resize, make a thumbnail, and store. The first photo of an owner becomes its cover. */
export async function addPhoto(
  owner: Owner,
  file: Blob,
  opts: { caption?: string; eventId?: string } = {},
): Promise<string> {
  // Image work happens BEFORE the transaction: an IndexedDB transaction
  // closes itself if you await anything that isn't a database call.
  const full = await resizeImage(file, 1600, 0.85);
  const thumb = await resizeImage(file, 320, 0.75);
  const [field, value] = ownerKey(owner);
  const id = uid();

  await db.transaction('rw', db.photos, db.photoBlobs, async () => {
    const hasCover = (await db.photos.where(field).equals(value).filter((p) => p.isCover === 1).count()) > 0;
    await db.photos.add({
      id,
      ...owner,
      eventId: opts.eventId,
      caption: opts.caption,
      createdAt: now(),
      mime: full.blob.type,
      width: full.width,
      height: full.height,
      isCover: hasCover ? 0 : 1,
      thumb: thumb.blob,
    });
    await db.photoBlobs.add({ photoId: id, data: full.blob });
  });
  return id;
}

export function listPhotos(owner: Owner): Promise<Photo[]> {
  const [field, value] = ownerKey(owner);
  return db.photos.where(field).equals(value).sortBy('createdAt');
}

export async function updatePhoto(
  photoId: string,
  patch: { caption?: string; eventId?: string },
): Promise<void> {
  await db.photos.update(photoId, patch);
}

/** Cover photos for many owners at once, e.g. for list thumbnails. Returns ownerId -> thumbnail. */
export async function getCovers(field: 'recipeId' | 'sessionId', ids: string[]): Promise<Map<string, Blob>> {
  const photos = await db.photos.where(field).anyOf(ids).filter((p) => p.isCover === 1).toArray();
  return new Map(photos.map((p) => [p[field]!, p.thumb]));
}

export async function getPhotoFull(photoId: string): Promise<Blob | undefined> {
  return (await db.photoBlobs.get(photoId))?.data;
}

export async function setCover(photoId: string): Promise<void> {
  await db.transaction('rw', db.photos, async () => {
    const p = await db.photos.get(photoId);
    if (!p) throw new Error('Photo not found');
    const [field, value] = p.recipeId ? ['recipeId', p.recipeId] : ['sessionId', p.sessionId!];
    await db.photos.where(field).equals(value).modify({ isCover: 0 });
    await db.photos.update(photoId, { isCover: 1 });
  });
}

export async function deletePhoto(photoId: string): Promise<void> {
  await db.transaction('rw', db.photos, db.photoBlobs, async () => {
    const p = await db.photos.get(photoId);
    if (!p) return;
    await db.photos.delete(photoId);
    await db.photoBlobs.delete(photoId);
    if (p.isCover === 1) {
      // Promote the oldest remaining photo to cover.
      const [field, value] = p.recipeId ? ['recipeId', p.recipeId] : ['sessionId', p.sessionId!];
      const rest = await db.photos.where(field).equals(value).sortBy('createdAt');
      if (rest[0]) await db.photos.update(rest[0].id, { isCover: 1 });
    }
  });
}

// ---------- Baker's percentages ----------

/** Split a leaven into its flour and water, using its hydration (default 100%). */
export function leavenSplit(i: Ingredient): { flourG: number; waterG: number } {
  const h = i.hydrationPct ?? DEFAULT_LEAVEN_HYDRATION;
  const flourG = i.grams / (1 + h / 100);
  return { flourG, waterG: i.grams - flourG };
}

export interface BakersMath {
  flourG: number; // total flour, including the flour inside the leaven
  waterG: number; // total liquid, including the water inside the leaven
  leavenFlourG: number;
  leavenWaterG: number;
  doughG: number;
  hydrationPct: number | null; // null when there is no flour
  saltPct: number | null;
  leavenPct: number | null; // leaven weight / total flour
  prefermentedFlourPct: number | null; // leaven flour / total flour
  perIngredient: Record<string, number | null>; // ingredient id -> % of total flour
}

export function bakersPercentages(ingredients: Ingredient[]): BakersMath {
  const total = (kind: IngredientKind) =>
    ingredients.filter((i) => i.kind === kind).reduce((sum, i) => sum + i.grams, 0);
  let leavenFlourG = 0;
  let leavenWaterG = 0;
  for (const i of ingredients) {
    if (i.kind !== 'leaven') continue;
    const split = leavenSplit(i);
    leavenFlourG += split.flourG;
    leavenWaterG += split.waterG;
  }
  const flourG = total('flour') + leavenFlourG;
  const waterG = total('liquid') + leavenWaterG;
  const pct = (g: number) => (flourG > 0 ? (100 * g) / flourG : null);
  return {
    flourG,
    waterG,
    leavenFlourG,
    leavenWaterG,
    doughG: ingredients.reduce((sum, i) => sum + i.grams, 0),
    hydrationPct: pct(waterG),
    saltPct: pct(total('salt')),
    leavenPct: pct(total('leaven')),
    prefermentedFlourPct: pct(leavenFlourG),
    perIngredient: Object.fromEntries(ingredients.map((i) => [i.id, pct(i.grams)])),
  };
}

/** Scale all ingredients so total flour (including leaven flour) equals targetFlourG. */
export function scaleToFlour(ingredients: Ingredient[], targetFlourG: number): Ingredient[] {
  const { flourG } = bakersPercentages(ingredients);
  if (flourG === 0) return ingredients;
  const k = targetFlourG / flourG;
  return ingredients.map((i) => ({ ...i, grams: Math.round(i.grams * k * 10) / 10 }));
}
