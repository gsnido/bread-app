import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  bakersPercentages,
  createRecipe,
  db,
  newIngredient,
  saveAsVariant,
  softDeleteRecipe,
  startSessionFromRecipe,
  updateRecipe,
  type Ingredient,
  type Recipe,
  type Step,
} from '../db.ts';
import BakersStats from '../components/BakersStats.tsx';
import IngredientsEditor from '../components/IngredientsEditor.tsx';
import StepsEditor from '../components/StepsEditor.tsx';
import NumberField from '../components/NumberField.tsx';
import PhotoGallery from '../components/PhotoGallery.tsx';
import Comments from '../components/Comments.tsx';
import { dateFmt } from '../lib/format.ts';

/** The editable part of a recipe. */
interface Draft {
  name: string;
  description: string;
  notes: string;
  ovenTempC?: number;
  bakeMin?: number;
  ingredients: Ingredient[];
  steps: Step[];
}

const emptyDraft = (): Draft => ({
  name: '',
  description: '',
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
  description: r.description ?? '',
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
    description: d.description.trim() || undefined,
    notes: d.notes.trim() || undefined,
    ovenTempC: d.ovenTempC,
    bakeMin: d.bakeMin,
    ingredients: d.ingredients
      .filter((i) => i.name.trim() !== '' || i.grams > 0)
      .map((i) => ({ ...i, name: i.name.trim() })),
    steps: d.steps.filter((s) => s.text.trim() !== '').map((s) => ({ ...s, text: s.text.trim() })),
  };
}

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
  const [error, setError] = useState<string | null>(null);

  // Direct parents, for the "Variant of …" line.
  const parents = useLiveQuery(async () => {
    if (!recipe) return [];
    const edges = await db.lineage.where('childId').equals(recipe.id).toArray();
    const rs = await db.recipes.bulkGet(edges.map((e) => e.parentId));
    return edges.map((e, i) => ({ edge: e, recipe: rs[i] }));
  }, [recipe?.id]);

  // Bakes that started from this recipe, newest first.
  const bakes = useLiveQuery(
    async () => (recipe ? (await db.sessions.where('recipeId').equals(recipe.id).sortBy('startedAt')).reverse() : []),
    [recipe?.id],
  );

  const math = bakersPercentages(draft.ingredients);
  const dirty = JSON.stringify(cleanDraft(draft)) !== savedJson;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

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

  async function handleBake() {
    if (!recipe) return;
    const sessionId = await startSessionFromRecipe(recipe.id);
    navigate(`/sessions/${sessionId}`);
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

      <label className="field">
        <span>Short description</span>
        <input
          value={draft.description}
          onChange={(e) => set('description', e.target.value)}
          placeholder="e.g. Open-crumb sourdough with 20% whole wheat"
          maxLength={120}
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

      <BakersStats math={math} />

      <h2>Ingredients</h2>
      <IngredientsEditor ingredients={draft.ingredients} math={math} onChange={(v) => set('ingredients', v)} />

      <h2>Steps</h2>
      <StepsEditor steps={draft.steps} onChange={(v) => set('steps', v)} />

      <h2>Bake</h2>
      <div className="inline-fields">
        <label className="small">Oven <NumberField ariaLabel="Oven temperature" className="narrow" value={draft.ovenTempC} min={0} onChange={(v) => set('ovenTempC', v)} /> °C</label>
        <label className="small">Time <NumberField ariaLabel="Bake time" className="narrow" value={draft.bakeMin} min={0} onChange={(v) => set('bakeMin', v)} /> min</label>
      </div>

      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>

      {error && <p className="error">{error}</p>}

      <div className="actions">
        <button type="button" className="primary" onClick={handleSave} disabled={!isNew && !dirty}>
          {isNew ? 'Create recipe' : dirty ? 'Save' : 'Saved'}
        </button>
        {!isNew && (
          <>
            <button type="button" onClick={handleBake} disabled={dirty} title={dirty ? 'Save your changes first' : undefined}>
              Bake this recipe
            </button>
            <button type="button" onClick={() => setVariantOpen((o) => !o)}>Save as variant…</button>
            <button type="button" className="danger" onClick={handleDelete}>Delete</button>
          </>
        )}
      </div>
      {!isNew && dirty && <p className="muted small">Save your changes before starting a bake from this recipe.</p>}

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

      {!isNew && (
        <>
          <h2>Photos</h2>
          <PhotoGallery owner={{ recipeId: recipe.id }} />
          <h2>Comments</h2>
          <Comments owner={{ recipeId: recipe.id }} />
        </>
      )}
      {isNew && <p className="muted small">You can add photos and comments after creating the recipe.</p>}

      {bakes && bakes.length > 0 && (
        <>
          <h2>Bakes of this recipe</h2>
          <ul className="card-list">
            {bakes.map((s) => (
              <li key={s.id}>
                <Link to={`/sessions/${s.id}`} className="card">
                  <strong>{dateFmt.format(s.startedAt)}</strong>
                  <span className="muted small">
                    {s.endedAt ? (s.rating ? '★'.repeat(s.rating) : 'Finished') : 'In progress'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
