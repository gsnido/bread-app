import { useState } from 'react';
import {
  DEFAULT_LEAVEN_HYDRATION,
  leavenSplit,
  newIngredient,
  scaleToFlour,
  type BakersMath,
  type Ingredient,
  type IngredientKind,
} from '../db.ts';
import { gramsText, pctText } from '../lib/format.ts';
import { move } from '../lib/list.ts';
import NumberField from './NumberField.tsx';

const KINDS: IngredientKind[] = ['flour', 'liquid', 'salt', 'leaven', 'other'];

interface Props {
  ingredients: Ingredient[];
  math: BakersMath;
  onChange: (ingredients: Ingredient[]) => void;
}

/** Ingredient rows with grams, type, baker's %, leaven hydration, and "scale to flour". */
export default function IngredientsEditor({ ingredients, math, onChange }: Props) {
  const [targetFlour, setTargetFlour] = useState<number | undefined>(undefined);

  const patch = (id: string, p: Partial<Ingredient>) =>
    onChange(ingredients.map((i) => (i.id === id ? { ...i, ...p } : i)));

  const changeKind = (ing: Ingredient, kind: IngredientKind) =>
    patch(ing.id, {
      kind,
      // Leaven gets a hydration (default 100%); other kinds don't need one.
      hydrationPct: kind === 'leaven' ? (ing.hydrationPct ?? DEFAULT_LEAVEN_HYDRATION) : undefined,
    });

  return (
    <>
      <div className="ingredients">
        <div className="ing-row ing-head muted small">
          <span>Name</span><span>Grams</span><span>Type</span><span>%</span><span />
        </div>
        {ingredients.map((ing, idx) => (
          <div className="ing-item" key={ing.id}>
            <div className="ing-row">
              <input
                aria-label="Ingredient name"
                value={ing.name}
                onChange={(e) => patch(ing.id, { name: e.target.value })}
                placeholder="Ingredient"
              />
              <NumberField ariaLabel="Grams" value={ing.grams} min={0} onChange={(v) => patch(ing.id, { grams: v ?? 0 })} />
              <select aria-label="Type" value={ing.kind} onChange={(e) => changeKind(ing, e.target.value as IngredientKind)}>
                {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <span className="pct">{pctText(math.perIngredient[ing.id] ?? null)}</span>
              <span className="row-actions">
                <button type="button" aria-label="Move up" onClick={() => onChange(move(ingredients, idx, -1))}>↑</button>
                <button type="button" aria-label="Move down" onClick={() => onChange(move(ingredients, idx, 1))}>↓</button>
                <button type="button" aria-label="Remove" onClick={() => onChange(ingredients.filter((i) => i.id !== ing.id))}>✕</button>
              </span>
            </div>
            {ing.kind === 'leaven' && <LeavenRow ing={ing} onHydration={(h) => patch(ing.id, { hydrationPct: h })} />}
          </div>
        ))}
      </div>
      <button type="button" onClick={() => onChange([...ingredients, newIngredient()])}>+ Add ingredient</button>

      <div className="inline-fields">
        <span>Scale to</span>
        <NumberField ariaLabel="Target flour in grams" value={targetFlour} min={0} onChange={setTargetFlour} placeholder="1000" />
        <span>g total flour</span>
        <button
          type="button"
          disabled={!targetFlour || math.flourG === 0}
          onClick={() => targetFlour && onChange(scaleToFlour(ingredients, targetFlour))}
        >
          Scale
        </button>
      </div>
    </>
  );
}

function LeavenRow({ ing, onHydration }: { ing: Ingredient; onHydration: (h: number | undefined) => void }) {
  const { flourG, waterG } = leavenSplit(ing);
  return (
    <div className="leaven-row small">
      <label>
        Leaven hydration
        <NumberField
          ariaLabel="Leaven hydration"
          className="narrow"
          value={ing.hydrationPct ?? DEFAULT_LEAVEN_HYDRATION}
          min={0}
          onChange={(v) => onHydration(v ?? DEFAULT_LEAVEN_HYDRATION)}
        />
        %
      </label>
      <span className="muted">= {gramsText(flourG)} flour + {gramsText(waterG)} water</span>
    </div>
  );
}
