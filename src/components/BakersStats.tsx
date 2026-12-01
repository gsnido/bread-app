import type { BakersMath } from '../db.ts';
import { gramsText, pctText } from '../lib/format.ts';

/** The summary box: total flour, water, hydration, salt, leaven, dough weight. */
export default function BakersStats({ math }: { math: BakersMath }) {
  return (
    <div className="stats">
      <div>
        <span className="muted small">Flour</span>
        <strong>{gramsText(math.flourG)}</strong>
        {math.leavenFlourG > 0 && <span className="muted tiny">incl. {gramsText(math.leavenFlourG)} in leaven</span>}
      </div>
      <div>
        <span className="muted small">Water</span>
        <strong>{gramsText(math.waterG)}</strong>
        {math.leavenWaterG > 0 && <span className="muted tiny">incl. {gramsText(math.leavenWaterG)} in leaven</span>}
      </div>
      <div><span className="muted small">Hydration</span><strong>{pctText(math.hydrationPct)}</strong></div>
      <div><span className="muted small">Salt</span><strong>{pctText(math.saltPct)}</strong></div>
      <div>
        <span className="muted small">Leaven</span>
        <strong>{pctText(math.leavenPct)}</strong>
        {math.leavenFlourG > 0 && <span className="muted tiny">{pctText(math.prefermentedFlourPct)} of flour</span>}
      </div>
      <div><span className="muted small">Dough</span><strong>{gramsText(math.doughG)}</strong></div>
    </div>
  );
}
