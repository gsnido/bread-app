import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  bakersPercentages,
  createRecipe,
  db,
  newIngredient,
  newStep,
  saveAsVariant,
  scaleToFlour,
  softDeleteRecipe,
  updateRecipe,
  type Ingredient,
  type IngredientKind,
  type Recipe,
  type Step,
} from '../db.ts';
import NumberField from '../components/NumberField.tsx';

/** The editable part of a recipe. */
interface Draft {
  name: string;
  notes: string;
  ovenTempC?: number;
  bakeMin?: number;
  ingredients: Ingredient[];
  steps: Step[];
}

const KINDS: IngredientKind[] = ['flour', 'liquid', 'salt', 'leaven', 'other'];

const emptyDraft = (): Draft => ({
  name: '',
  notes: '',
  ingredients: [
    newIngredient('Bread flour', 500, 'flour'),
    newIngredient('Water', 350, 'liquid'),
    newIngredient('Salt', 10, 'salt'),
  ],
  steps: [],
});

const draftFrom = (r: Recipe): Draft => ({
  name: r.name,
  notes: r.notes ?? '',
  ovenTempC: r.ovenTempC,
  bakeMin: r.bakeMin,
  ingredients: r.ingredients,
  steps: r.steps,
});

/** Drop rows the user left completely empty, and trim text. */
function cleanDraft(d: Draft) {
  return {
    name: d.name.trim(),
    notes: d.notes.trim() || undefined,
    ovenTempC: d.ovenTempC,
    bakeMin: d.bakeMin,
    ingredients: d.ingredients
      .filter((i) => i.name.trim() !== '' || i.grams > 0)
      .map((i) => ({ ...i, name: i.name.trim() })),
    steps: d.steps.filter((s) => s.text.trim() !== '').map((s) => ({ ...s, text: s.text.trim() })),
  };
}

function move<T>(list: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const copy = [...list];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

const pctText = (p: number | null, digits = 1) => (p === null ? '–' : `${p.toFixed(digits)}%`);

// ---------- Page: loads the recipe, then shows the form ----------

export default function RecipeEditor() {
  const { id } = useParams();
  // null = not found, undefined = still loading
  const stored = useLiveQuery(async () => (id ? ((await db.recipes.get(id)) ?? null) : null), [id]);

  if (id && stored === undefined) return <p className="muted">Loading…</p>;
  if (id && (stored === null || stored?.deletedAt)) {
    return <p>Recipe not found. <Link to="/">Back to recipes</Link></p>;
  }
  // key={id} gives a fresh form when you navigate to another recipe (e.g. a new variant).
  return <RecipeForm key={id ?? 'new'} recipe={stored ?? undefined} />;
}

// ---------- The form itself ----------

function RecipeForm({ recipe }: { recipe?: Recipe }) {
  const navigate = useNavigate();
  const isNew = !recipe;
  const [draft, setDraft] = useState<Draft>(() => (recipe ? draftFrom(recipe) : emptyDraft()));
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(cleanDraft(draft)));
  const [variantOpen, setVariantOpen] = useState(false);
  const [changeNote, setChangeNote] = useState('');
  const [targetFlour, setTargetFlour] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  // Direct parents, for the "Variant of …" line.
  const parents = useLiveQuery(async () => {
    if (!recipe) return [];
    const edges = await db.lineage.where('childId').equals(recipe.id).toArray();
    const rs = await db.recipes.bulkGet(edges.map((e) => e.parentId));
    return edges.map((e, i) => ({ edge: e, recipe: rs[i] }));
  }, [recipe?.id]);

  const math = bakersPercentages(draft.ingredients);
  const totalDough = draft.ingredients.reduce((s, i) => s + i.grams, 0);
  const dirty = JSON.stringify(cleanDraft(draft)) !== savedJson;

  // --- helpers to update parts of the draft ---
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setIngredient = (id: string, patch: Partial<Ingredient>) =>
    set('ingredients', draft.ingredients.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const setStep = (id: string, patch: Partial<Step>) =>
    set('steps', draft.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  function validate() {
    const clean = cleanDraft(draft);
    if (!clean.name) {
      setError('Give the recipe a name.');
      return null;
    }
    setError(null);
    return clean;
  }

  async function handleSave() {
    const clean = validate();
    if (!clean) return;
    if (isNew) {
      const newId = await createRecipe(clean);
      navigate(`/recipes/${newId}`, { replace: true });
    } else {
      await updateRecipe(recipe.id, clean);
      setSavedJson(JSON.stringify(clean));
    }
  }

  async function handleSaveVariant() {
    const clean = validate();
    if (!clean || !recipe) return;
    const newId = await saveAsVariant(recipe.id, clean, { changeNote: changeNote.trim() || undefined });
    setVariantOpen(false);
    setChangeNote('');
    navigate(`/recipes/${newId}`);
  }

  async function handleDelete() {
    if (!recipe) return;
    if (!confirm(`Delete “${recipe.name}”? Its baking history and variants are kept.`)) return;
    await softDeleteRecipe(recipe.id);
    navigate('/');
  }

  return (
    <section className="editor">
      <p><Link to="/">← Recipes</Link></p>

      <label className="field">
        <span>Name</span>
        <input
          value={draft.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="e.g. Country sourdough"
          autoFocus={isNew}
        />
      </label>

      {parents && parents.length > 0 && (
        <p className="muted small">
          Variant of{' '}
          {parents.map(({ edge, recipe: p }, i) => (
            <span key={edge.parentId}>
              {i > 0 && ', '}
              {p ? <Link to={`/recipes/${p.id}`}>{p.name}</Link> : 'a deleted recipe'}
              {edge.changeNote && ` (${edge.changeNote})`}
            </span>
          ))}
        </p>
      )}

      {/* ---------- Baker's math summary ---------- */}
      <div className="stats">
        <div><span className="muted small">Flour</span><strong>{math.flourG} g</strong></div>
        <div><span className="muted small">Hydration</span><strong>{pctText(math.hydrationPct)}</strong></div>
        <div><span className="muted small">Salt</span><strong>{pctText(math.saltPct)}</strong></div>
        <div><span className="muted small">Leaven</span><strong>{pctText(math.leavenPct)}</strong></div>
        <div><span className="muted small">Dough</span><strong>{Math.round(totalDough)} g</strong></div>
      </div>

      {/* ---------- Ingredients ---------- */}
      <h2>Ingredients</h2>
      <div className="ingredients">
        <div className="ing-row ing-head muted small">
          <span>Name</span><span>Grams</span><span>Type</span><span>%</span><span />
        </div>
        {draft.ingredients.map((ing, idx) => (
          <div className="ing-row" key={ing.id}>
            <input
              aria-label="Ingredient name"
              value={ing.name}
              onChange={(e) => setIngredient(ing.id, { name: e.target.value })}
              placeholder="Ingredient"
            />
            <NumberField
              ariaLabel="Grams"
              value={ing.grams}
              min={0}
              onChange={(v) => setIngredient(ing.id, { grams: v ?? 0 })}
            />
            <select
              aria-label="Type"
              value={ing.kind}
              onChange={(e) => setIngredient(ing.id, { kind: e.target.value as IngredientKind })}
            >
              {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <span className="pct">{pctText(math.perIngredient[ing.id] ?? null)}</span>
            <span className="row-actions">
              <button type="button" aria-label="Move up" onClick={() => set('ingredients', move(draft.ingredients, idx, -1))}>↑</button>
              <button type="button" aria-label="Move down" onClick={() => set('ingredients', move(draft.ingredients, idx, 1))}>↓</button>
              <button type="button" aria-label="Remove" onClick={() => set('ingredients', draft.ingredients.filter((i) => i.id !== ing.id))}>✕</button>
            </span>
          </div>
        ))}
      </div>
      <button type="button" onClick={() => set('ingredients', [...draft.ingredients, newIngredient()])}>
        + Add ingredient
      </button>

      <div className="scale">
        <span>Scale to</span>
        <NumberField ariaLabel="Target flour in grams" value={targetFlour} min={0} onChange={setTargetFlour} placeholder="1000" />
        <span>g flour</span>
        <button
          type="button"
          disabled={!targetFlour || math.flourG === 0}
          onClick={() => targetFlour && set('ingredients', scaleToFlour(draft.ingredients, targetFlour))}
        >
          Scale
        </button>
      </div>

      {/* ---------- Steps ---------- */}
      <h2>Steps</h2>
      <ol className="steps">
        {draft.steps.map((step, idx) => (
          <li key={step.id} className="step-row">
            <textarea
              aria-label={`Step ${idx + 1}`}
              rows={2}
              value={step.text}
              onChange={(e) => setStep(step.id, { text: e.target.value })}
              placeholder="e.g. Mix flour and water, rest 30 min"
            />
            <label className="small">
              <NumberField
                ariaLabel="Duration in minutes"
                className="narrow"
                value={step.durationMin}
                min={0}
                onChange={(v) => setStep(step.id, { durationMin: v })}
                placeholder="min"
              />
              min
            </label>
            <span className="row-actions">
              <button type="button" aria-label="Move up" onClick={() => set('steps', move(draft.steps, idx, -1))}>↑</button>
              <button type="button" aria-label="Move down" onClick={() => set('steps', move(draft.steps, idx, 1))}>↓</button>
              <button type="button" aria-label="Remove" onClick={() => set('steps', draft.steps.filter((s) => s.id !== step.id))}>✕</button>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => set('steps', [...draft.steps, newStep()])}>+ Add step</button>

      {/* ---------- Bake settings and notes ---------- */}
      <h2>Bake</h2>
      <div className="scale">
        <label className="small">Oven <NumberField ariaLabel="Oven temperature" className="narrow" value={draft.ovenTempC} min={0} onChange={(v) => set('ovenTempC', v)} /> °C</label>
        <label className="small">Time <NumberField ariaLabel="Bake time" className="narrow" value={draft.bakeMin} min={0} onChange={(v) => set('bakeMin', v)} /> min</label>
      </div>

      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>

      {/* ---------- Actions ---------- */}
      {error && <p className="error">{error}</p>}

      <div className="actions">
        <button type="button" className="primary" onClick={handleSave} disabled={!isNew && !dirty}>
          {isNew ? 'Create recipe' : dirty ? 'Save' : 'Saved'}
        </button>
        {!isNew && (
          <>
            <button type="button" onClick={() => setVariantOpen((o) => !o)}>Save as variant…</button>
            <button type="button" className="danger" onClick={handleDelete}>Delete</button>
          </>
        )}
      </div>

      {variantOpen && (
        <div className="variant-box">
          <p className="small">
            Creates a new recipe from what's on screen, linked to “{recipe?.name}”. The original stays unchanged, and photos aren't copied.
          </p>
          <label className="field">
            <span>What changed? (optional)</span>
            <input value={changeNote} onChange={(e) => setChangeNote(e.target.value)} placeholder="e.g. +5% water, 20% whole wheat" />
          </label>
          <div className="actions">
            <button type="button" className="primary" onClick={handleSaveVariant}>Create variant</button>
            <button type="button" onClick={() => setVariantOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
