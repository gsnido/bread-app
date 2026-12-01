import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { bakersPercentages, getCovers, listRecipes } from '../db.ts';
import Thumb from '../components/Thumb.tsx';
import { dateFmt, gramsText } from '../lib/format.ts';

const pctText = (p: number | null) => (p === null ? '–' : `${Math.round(p)}%`);

export default function RecipeList() {
  // useLiveQuery re-runs automatically whenever the recipes change.
  const data = useLiveQuery(async () => {
    const recipes = await listRecipes();
    const covers = await getCovers('recipeId', recipes.map((r) => r.id));
    return { recipes, covers };
  }, []);
  const recipes = data?.recipes;

  return (
    <section>
      <div className="row-between">
        <h1>Recipes</h1>
        <Link to="/recipes/new" className="button primary">+ New recipe</Link>
      </div>

      {recipes === undefined && <p className="muted">Loading…</p>}

      {recipes?.length === 0 && (
        <p className="muted">No recipes yet. Create your first one with “New recipe”.</p>
      )}

      <ul className="card-list">
        {recipes?.map((r) => {
          const math = bakersPercentages(r.ingredients);
          return (
            <li key={r.id}>
              <Link to={`/recipes/${r.id}`} className="card with-thumb">
                <Thumb blob={data?.covers.get(r.id)} />
                <span className="card-text">
                <strong>{r.name}</strong>
                {r.description && <span className="small description">{r.description}</span>}
                <span className="muted small">
                  {math.flourG > 0 ? `${gramsText(math.flourG)} flour · ${pctText(math.hydrationPct)} hydration · ` : ''}
                  updated {dateFmt.format(r.updatedAt)}
                </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
