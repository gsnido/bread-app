import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  addEvent,
  bakersPercentages,
  db,
  deleteEvent,
  deleteSession,
  finishSession,
  reopenSession,
  saveSessionAsRecipe,
  updateEvent,
  updateSession,
  type Ingredient,
  type Session,
  type SessionEvent,
  type Step,
} from '../db.ts';
import BakersStats from '../components/BakersStats.tsx';
import IngredientsEditor from '../components/IngredientsEditor.tsx';
import StepsEditor from '../components/StepsEditor.tsx';
import NumberField from '../components/NumberField.tsx';
import PhotoGallery from '../components/PhotoGallery.tsx';
import Comments from '../components/Comments.tsx';
import { dateTimeFmt, durationText, fromLocalInput, timeFmt, toLocalInput } from '../lib/format.ts';

/** One tap logs these with the current time. Edit the list to match how you bake. */
const QUICK_EVENTS = [
  'Levain built', 'Autolyse', 'Mixed', 'Stretch & fold', 'Bulk done',
  'Pre-shaped', 'Shaped', 'Into fridge', 'Out of fridge', 'Into oven', 'Lid off', 'Out of oven',
];

/** Everything on this screen that autosaves (events are saved separately, right away). */
interface Draft {
  name: string;
  ingredients: Ingredient[];
  steps: Step[];
  ovenTempC?: number;
  bakeMin?: number;
  roomTempC?: number;
  doughTempC?: number;
  rating?: number;
  crumbNotes: string;
  crustNotes: string;
  notes: string;
}

const draftFrom = (s: Session): Draft => ({
  name: s.name,
  ingredients: s.ingredients,
  steps: s.steps,
  ovenTempC: s.ovenTempC,
  bakeMin: s.bakeMin,
  roomTempC: s.roomTempC,
  doughTempC: s.doughTempC,
  rating: s.rating,
  crumbNotes: s.crumbNotes ?? '',
  crustNotes: s.crustNotes ?? '',
  notes: s.notes ?? '',
});

const toFields = (d: Draft) => ({
  ...d,
  name: d.name.trim() || 'Untitled bake',
  crumbNotes: d.crumbNotes.trim() || undefined,
  crustNotes: d.crustNotes.trim() || undefined,
  notes: d.notes.trim() || undefined,
});

// ---------- Page: loads the session ----------

export default function SessionScreen() {
  const { id } = useParams();
  const session = useLiveQuery(async () => (id ? ((await db.sessions.get(id)) ?? null) : null), [id]);

  if (session === undefined) return <p className="muted">Loading…</p>;
  if (session === null) return <p>Bake not found. <Link to="/sessions">Back to bakes</Link></p>;
  return <SessionForm key={session.id} session={session} />;
}

// ---------- Autosave hook ----------

/**
 * Saves the draft 600 ms after the last change, and immediately when the
 * page is hidden (phone locked, app switched) or the screen is left.
 */
function useAutosave(sessionId: string, draft: Draft) {
  const latest = useRef(draft);
  const savedJson = useRef(JSON.stringify(toFields(draft)));
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const flush = useCallback(async () => {
    const fields = toFields(latest.current);
    const json = JSON.stringify(fields);
    if (json === savedJson.current) return;
    savedJson.current = json;
    await updateSession(sessionId, fields);
    setSavedAt(Date.now());
  }, [sessionId]);

  useEffect(() => {
    latest.current = draft;
    const t = setTimeout(() => void flush(), 600);
    return () => clearTimeout(t);
  }, [draft, flush]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void flush(); // leaving the screen
    };
  }, [flush]);

  return { savedAt, flush };
}

/** Re-renders every 30 s so "time since last event" stays current. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

// ---------- The session screen ----------

function SessionForm({ session }: { session: Session }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(session));
  const { savedAt, flush } = useAutosave(session.id, draft);
  const [customLabel, setCustomLabel] = useState('');
  const [customNote, setCustomNote] = useState('');
  const finished = !!session.endedAt;
  const now = useNow(!finished);

  const recipe = useLiveQuery(
    async () => (session.recipeId ? ((await db.recipes.get(session.recipeId)) ?? null) : null),
    [session.recipeId],
  );

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const math = bakersPercentages(draft.ingredients);
  const events = [...session.events].sort((a, b) => a.ts - b.ts);
  const lastEvent = events.at(-1);

  async function logCustom() {
    const label = customLabel.trim();
    if (!label) return;
    await addEvent(session.id, label, customNote.trim() || undefined);
    setCustomLabel('');
    setCustomNote('');
  }

  async function handleFinish() {
    await flush();
    await finishSession(session.id);
  }

  async function handleSaveAsRecipe() {
    await flush();
    const name = prompt('Name for the new recipe:', draft.name);
    if (name === null) return;
    const recipeId = await saveSessionAsRecipe(session.id, name.trim() || draft.name);
    navigate(`/recipes/${recipeId}`);
  }

  async function handleDelete() {
    if (!confirm('Delete this bake, with its events, photos and comments? This cannot be undone.')) return;
    await deleteSession(session.id);
    navigate('/sessions', { replace: true });
  }

  return (
    <section className="editor">
      <p><Link to="/sessions">← Bakes</Link></p>

      <label className="field">
        <span>Bake</span>
        <input value={draft.name} onChange={(e) => set('name', e.target.value)} />
      </label>
      <p className="muted small">
        Started {dateTimeFmt.format(session.startedAt)}
        {session.recipeId && (
          <>
            {' · from '}
            {recipe ? <Link to={`/recipes/${recipe.id}`}>{recipe.name}</Link> : 'a deleted recipe'}
          </>
        )}
        {!session.recipeId && ' · blank bake'}
        {finished && ` · finished ${dateTimeFmt.format(session.endedAt!)}`}
        {' · '}
        <span>{savedAt ? `saved ${timeFmt.format(savedAt)}` : 'changes save automatically'}</span>
      </p>

      {/* ---------- Event log ---------- */}
      <h2>Timeline</h2>
      {!finished && (
        <>
          <div className="chips">
            {QUICK_EVENTS.map((label) => (
              <button type="button" key={label} onClick={() => addEvent(session.id, label)}>{label}</button>
            ))}
          </div>
          <div className="inline-fields event-entry">
            <input placeholder="Other event" value={customLabel} onChange={(e) => setCustomLabel(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && logCustom()} />
            <input placeholder="Note (optional)" value={customNote} onChange={(e) => setCustomNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && logCustom()} />
            <button type="button" onClick={logCustom} disabled={!customLabel.trim()}>Log now</button>
          </div>
          {lastEvent && (
            <p className="muted small">{durationText(now - lastEvent.ts)} since “{lastEvent.label}”</p>
          )}
        </>
      )}

      {events.length === 0 ? (
        <p className="muted small">No events yet. Tap a button above when something happens.</p>
      ) : (
        <ol className="timeline">
          {events.map((ev, i) => (
            <EventRow
              key={ev.id}
              ev={ev}
              sinceStart={ev.ts - session.startedAt}
              sincePrev={i > 0 ? ev.ts - events[i - 1].ts : undefined}
              onChange={(patch) => updateEvent(session.id, ev.id, patch)}
              onDelete={() => deleteEvent(session.id, ev.id)}
            />
          ))}
        </ol>
      )}

      <h2>Photos</h2>
      <PhotoGallery owner={{ sessionId: session.id }} events={session.events} />

      {/* ---------- What went into the dough ---------- */}
      <h2>Ingredients</h2>
      <BakersStats math={math} />
      <div style={{ height: '0.5rem' }} />
      <IngredientsEditor ingredients={draft.ingredients} math={math} onChange={(v) => set('ingredients', v)} />

      <h2>Steps</h2>
      <StepsEditor steps={draft.steps} onChange={(v) => set('steps', v)} />

      {/* ---------- Conditions and result ---------- */}
      <h2>Conditions</h2>
      <div className="inline-fields">
        <label className="small">Room <NumberField ariaLabel="Room temperature" className="narrow" value={draft.roomTempC} onChange={(v) => set('roomTempC', v)} /> °C</label>
        <label className="small">Dough <NumberField ariaLabel="Dough temperature" className="narrow" value={draft.doughTempC} onChange={(v) => set('doughTempC', v)} /> °C</label>
        <label className="small">Oven <NumberField ariaLabel="Oven temperature" className="narrow" value={draft.ovenTempC} min={0} onChange={(v) => set('ovenTempC', v)} /> °C</label>
        <label className="small">Bake <NumberField ariaLabel="Bake time" className="narrow" value={draft.bakeMin} min={0} onChange={(v) => set('bakeMin', v)} /> min</label>
      </div>

      <h2>Result</h2>
      <div className="rating" role="group" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            type="button"
            key={n}
            aria-label={`${n} star${n > 1 ? 's' : ''}`}
            aria-pressed={draft.rating === n}
            className={draft.rating !== undefined && n <= draft.rating ? 'star on' : 'star'}
            onClick={() => set('rating', draft.rating === n ? undefined : n)}
          >
            ★
          </button>
        ))}
      </div>
      <label className="field">
        <span>Crumb</span>
        <textarea rows={2} value={draft.crumbNotes} onChange={(e) => set('crumbNotes', e.target.value)} placeholder="Open, even, gummy…" />
      </label>
      <label className="field">
        <span>Crust</span>
        <textarea rows={2} value={draft.crustNotes} onChange={(e) => set('crustNotes', e.target.value)} placeholder="Colour, thickness, ear…" />
      </label>
      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="What to change next time" />
      </label>

      <h2>Comments</h2>
      <Comments owner={{ sessionId: session.id }} />

      <div className="actions">
        {finished ? (
          <button type="button" onClick={() => reopenSession(session.id)}>Reopen bake</button>
        ) : (
          <button type="button" className="primary" onClick={handleFinish}>Finish bake</button>
        )}
        <button type="button" onClick={handleSaveAsRecipe}>Save as recipe…</button>
        <button type="button" className="danger" onClick={handleDelete}>Delete</button>
      </div>
      <p className="muted small">
        “Save as recipe” turns this bake into a new recipe.
        {session.recipeId ? ' It will be linked as a variant of the recipe you started from.' : ''}
      </p>
    </section>
  );
}

// ---------- One row in the timeline ----------

interface EventRowProps {
  ev: SessionEvent;
  sinceStart: number;
  sincePrev?: number;
  onChange: (patch: Partial<Omit<SessionEvent, 'id'>>) => void;
  onDelete: () => void;
}

function EventRow({ ev, sinceStart, sincePrev, onChange, onDelete }: EventRowProps) {
  // Local copy while editing; saved when you press "Done".
  const [edit, setEdit] = useState<{ label: string; time: string; note: string } | null>(null);

  function save() {
    if (!edit) return;
    const ts = fromLocalInput(edit.time);
    onChange({ label: edit.label.trim() || ev.label, ts: ts ?? ev.ts, note: edit.note.trim() || undefined });
    setEdit(null);
  }

  return (
    <li className="event">
      <div className="event-main">
        <span className="event-time">{timeFmt.format(ev.ts)}</span>
        <span>
          <strong>{ev.label}</strong>
          {ev.note && <span className="muted"> — {ev.note}</span>}
        </span>
        <span className="muted tiny">
          +{durationText(sinceStart)}
          {sincePrev !== undefined && ` (${durationText(sincePrev)} after previous)`}
        </span>
        <span className="row-actions">
          <button
            type="button"
            aria-label="Edit event"
            onClick={() => setEdit(edit ? null : { label: ev.label, time: toLocalInput(ev.ts), note: ev.note ?? '' })}
          >
            ✎
          </button>
          <button type="button" aria-label="Delete event" onClick={onDelete}>✕</button>
        </span>
      </div>
      {edit && (
        <div className="inline-fields">
          <input aria-label="Event label" value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
          <input type="datetime-local" aria-label="Event time" value={edit.time}
            onChange={(e) => setEdit({ ...edit, time: e.target.value })} />
          <input aria-label="Event note" placeholder="Note" value={edit.note}
            onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
          <button type="button" className="primary" onClick={save}>Done</button>
          <button type="button" onClick={() => setEdit(null)}>Cancel</button>
        </div>
      )}
    </li>
  );
}
