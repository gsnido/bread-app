import { newStep, type Step } from '../db.ts';
import { move } from '../lib/list.ts';
import NumberField from './NumberField.tsx';

interface Props {
  steps: Step[];
  onChange: (steps: Step[]) => void;
}

export default function StepsEditor({ steps, onChange }: Props) {
  const patch = (id: string, p: Partial<Step>) => onChange(steps.map((s) => (s.id === id ? { ...s, ...p } : s)));

  return (
    <>
      <ol className="steps">
        {steps.map((step, idx) => (
          <li key={step.id} className="step-row">
            <textarea
              aria-label={`Step ${idx + 1}`}
              rows={2}
              value={step.text}
              onChange={(e) => patch(step.id, { text: e.target.value })}
              placeholder="e.g. Mix flour and water, rest 30 min"
            />
            <label className="small">
              <NumberField
                ariaLabel="Duration in minutes"
                className="narrow"
                value={step.durationMin}
                min={0}
                onChange={(v) => patch(step.id, { durationMin: v })}
                placeholder="min"
              />
              min
            </label>
            <span className="row-actions">
              <button type="button" aria-label="Move up" onClick={() => onChange(move(steps, idx, -1))}>↑</button>
              <button type="button" aria-label="Move down" onClick={() => onChange(move(steps, idx, 1))}>↓</button>
              <button type="button" aria-label="Remove" onClick={() => onChange(steps.filter((s) => s.id !== step.id))}>✕</button>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => onChange([...steps, newStep()])}>+ Add step</button>
    </>
  );
}
