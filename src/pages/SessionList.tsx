import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getCovers, listSessions } from '../db.ts';
import Thumb from '../components/Thumb.tsx';
import { dateTimeFmt } from '../lib/format.ts';

export default function SessionList() {
  const data = useLiveQuery(async () => {
    const sessions = await listSessions();
    const recipeIds = [...new Set(sessions.map((s) => s.recipeId).filter((id): id is string => !!id))];
    const recipes = await db.recipes.bulkGet(recipeIds);
    const recipeName = new Map(recipes.filter((r) => r).map((r) => [r!.id, r!.name]));
    const covers = await getCovers('sessionId', sessions.map((s) => s.id));
    return { sessions, recipeName, covers };
  }, []);

  return (
    <section>
      <div className="row-between">
        <h1>Bakes</h1>
        <Link to="/sessions/new" className="button primary">+ New bake</Link>
      </div>

      {data === undefined && <p className="muted">Loading…</p>}
      {data?.sessions.length === 0 && (
        <p className="muted">No bakes recorded yet. Start one with “New bake”.</p>
      )}

      <ul className="card-list">
        {data?.sessions.map((s) => (
          <li key={s.id}>
            <Link to={`/sessions/${s.id}`} className="card with-thumb">
              <Thumb blob={data.covers.get(s.id)} />
              <span className="card-text">
              <span className="row-between">
                <strong>{s.name}</strong>
                {!s.endedAt && <span className="badge">In progress</span>}
                {s.endedAt && s.rating && <span aria-label={`${s.rating} of 5`}>{'★'.repeat(s.rating)}</span>}
              </span>
              <span className="muted small">
                {dateTimeFmt.format(s.startedAt)}
                {s.recipeId ? ` · from ${data.recipeName.get(s.recipeId) ?? 'a deleted recipe'}` : ' · blank'}
              </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
