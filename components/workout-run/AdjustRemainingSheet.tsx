'use client';

import { useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { Button } from '@/components/ui/Button';
import { LIMITS, MAX_SET_WEIGHT_LB } from '@/lib/workout/schema';
import { WEIGHT_STEP_LB, clampWeight, formatWeight, parseWeightInput } from '@/lib/workout/setResults';

export interface AdjustValues {
  reps: number | null;
  durationSeconds: number | null;
  weightLb: number | null;
}

/** The small "change the rest of this exercise" link shown under the weight logger. */
export function AdjustLink({ remaining, onOpen, label }: { remaining: number; onOpen: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="focus-ring min-h-11 px-3 text-sm text-text-muted underline short:min-h-9"
    >
      {label ?? `Change next ${remaining === 1 ? 'round' : `${remaining} rounds`}`}
    </button>
  );
}

export function Stepper({
  label,
  unit,
  value,
  step,
  onChange,
  decimal,
  roundTo = 0.5,
}: {
  label: string;
  unit: string;
  value: string;
  step: number;
  onChange: (next: string) => void;
  decimal?: boolean;
  /** What a result of the + and - buttons is rounded to. */
  roundTo?: number;
}) {
  const bump = (delta: number) => {
    const current = Number(value.replace(',', '.'));
    const next = Math.max(0, (Number.isFinite(current) ? current : 0) + delta);
    onChange(String(Math.round(Math.round(next / roundTo) * roundTo * 100) / 100));
  };
  return (
    <div>
      <p className="mb-1 text-sm text-text-muted">{label}</p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Lower ${label.toLowerCase()}`}
          onClick={() => bump(-step)}
          className="focus-ring flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-surface-raised text-2xl leading-none"
        >
          −
        </button>
        <label className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl border border-border bg-bg px-2">
          <input
            inputMode={decimal ? 'decimal' : 'numeric'}
            aria-label={label}
            value={value}
            placeholder="—"
            onChange={(e) => onChange(e.target.value)}
            className="w-20 bg-transparent text-center text-2xl font-bold tabular-nums outline-none"
          />
          <span className="text-sm text-text-muted">{unit}</span>
        </label>
        <button
          type="button"
          aria-label={`Raise ${label.toLowerCase()}`}
          onClick={() => bump(step)}
          className="focus-ring flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-surface-raised text-2xl leading-none"
        >
          +
        </button>
      </div>
    </div>
  );
}

/** Whole number inside 1..max from typed text, or null when empty/invalid. */
function parseWhole(text: string, max: number): number | null {
  const n = Number(text.trim());
  if (text.trim() === '' || !Number.isFinite(n)) return null;
  return Math.min(max, Math.max(1, Math.round(n)));
}

/**
 * Change what the REMAINING rounds of one exercise ask for — weight, and reps (or seconds,
 * for a timed exercise). Opens with the current plan for the next round filled in. The
 * round just done is not touched. Only the amounts the exercise actually has are shown, so
 * a reps exercise stays a reps exercise.
 */
export function AdjustRemainingSheet({
  open,
  exerciseName,
  remaining,
  current,
  onApply,
  onClose,
}: {
  open: boolean;
  exerciseName: string;
  /** How many more rounds of this exercise are still to come. */
  remaining: number;
  /** What the next round is planned as right now. */
  current: AdjustValues;
  onApply: (values: AdjustValues) => void;
  onClose: () => void;
}) {
  const [reps, setReps] = useState(current.reps === null ? '' : String(current.reps));
  const [seconds, setSeconds] = useState(current.durationSeconds === null ? '' : String(current.durationSeconds));
  const [weight, setWeight] = useState(current.weightLb === null ? '' : String(current.weightLb));

  const typedWeight = parseWeightInput(weight);
  const newWeight = typedWeight === null || typedWeight <= 0 ? null : clampWeight(Math.min(typedWeight, MAX_SET_WEIGHT_LB));
  const newReps = current.reps === null ? null : (parseWhole(reps, LIMITS.MAX_REPS) ?? current.reps);
  const newSeconds = current.durationSeconds === null ? null : (parseWhole(seconds, LIMITS.MAX_STEP_SECONDS) ?? current.durationSeconds);

  return (
    <Sheet open={open} title={`${exerciseName}: next ${remaining === 1 ? 'round' : `${remaining} rounds`}`} onClose={onClose}>
      <p className="mb-4 text-sm text-text-muted">
        Changes the {remaining === 1 ? 'last round' : `remaining ${remaining} rounds`} of this exercise. The set you just did is not
        changed.
      </p>
      <div className="flex flex-col gap-4">
        {current.reps !== null && <Stepper label="Reps" unit="reps" value={reps} step={1} onChange={setReps} />}
        {current.durationSeconds !== null && <Stepper label="Seconds" unit="sec" value={seconds} step={5} onChange={setSeconds} />}
        <Stepper label="Weight" unit="lb" value={weight} step={WEIGHT_STEP_LB} onChange={setWeight} decimal />
      </div>
      <div className="mt-6 flex gap-3">
        <Button variant="secondary" className="flex-1" onClick={onClose}>
          Cancel
        </Button>
        <Button
          className="flex-1"
          onClick={() => onApply({ reps: newReps, durationSeconds: newSeconds, weightLb: newWeight })}
          aria-label={`Apply${newWeight !== null ? ` ${formatWeight(newWeight)}` : ''} to the next ${remaining === 1 ? 'round' : `${remaining} rounds`}`}
        >
          Apply
        </Button>
      </div>
    </Sheet>
  );
}
