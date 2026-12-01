import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { listRecipes, startBlankSession, startSessionFromRecipe } from '../db.ts';

/** The two ways to start a bake: from a recipe, or blank. */
export default function NewSession() {
  const navigate = useNavigate();
  const recipes = useLiveQuery(listRecipes, []);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);

  async function start(make: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    const id = await make();
    navigate(`/sessions/${id}`, { replace: true });
  }

  const shown = recipes?.filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <section>
      <p><Link to="/sessions">← Bakes</Link></p>
      <h1>New bake</h1>

      <button type="button" className="primary wide" disabled={busy} onClick={() => start(() => startBlankSession())}>
        Start a blank bake
      </button>

      <h2>Or start from a recipe</h2>
      {recipes && recipes.length > 5 && (
        <input className="wide" placeholder="Search recipes" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      {recipes?.length === 0 && <p className="muted">No recipes yet. <Link to="/recipes/new">Create one</Link>.</p>}
      <ul className="card-list">
        {shown?.map((r) => (
          <li key={r.id}>
            <button type="button" className="card as-button" disabled={busy} onClick={() => start(() => startSessionFromRecipe(r.id))}>
              <strong>{r.name}</strong>
              <span className="muted small">{r.ingredients.length} ingredients · {r.steps.length} steps</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
