import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { bakersPercentages, listRecipes } from '../db.ts';

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const pctText = (p: number | null) => (p === null ? '–' : `${Math.round(p)}%`);

export default function RecipeList() {
  // useLiveQuery re-runs automatically whenever the recipes change.
  const recipes = useLiveQuery(listRecipes, []);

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
              <Link to={`/recipes/${r.id}`} className="card">
                <strong>{r.name}</strong>
                <span className="muted small">
                  {math.flourG > 0 ? `${math.flourG} g flour · ${pctText(math.hydrationPct)} hydration · ` : ''}
                  updated {dateFmt.format(r.updatedAt)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
