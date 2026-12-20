'use client';

import { useState } from 'react';
import { formatMiles, formatPace, partMiles, partSeconds } from '@/lib/workout/cardio';
import { formatDuration } from '@/lib/workout/duration';
import { defaultTimeUnit, secondsToUnitValue } from '@/lib/workout/stepAmount';
import {
  MAX_CARDIO_PART_SECONDS,
  MAX_DISTANCE_MILES,
  MAX_INCLINE_PCT,
  MAX_SPEED_MPH,
  type WorkoutStep,
} from '@/lib/workout/schema';

type Unit = 'minutes' | 'seconds' | 'miles';

const INPUT = 'focus-ring w-16 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm';

/** A typed number inside (0, max] (or [0, max] with `allowZero`); undefined when blank or invalid. */
function parse(raw: string, max: number, allowZero = false): number | undefined {
  const n = Number(raw);
  if (raw === '' || !Number.isFinite(n) || n < 0 || (n === 0 && !allowZero)) return undefined;
  return Math.min(max, Math.round(n * 100) / 100);
}

/** Time or distance, speed and incline for one treadmill part, with what follows from them. */
export function CardioFields({ step, onChange }: { step: WorkoutStep; onChange: (next: WorkoutStep) => void }) {
  const [unit, setUnit] = useState<Unit>(() =>
    step.distanceMiles !== undefined ? 'miles' : step.durationSeconds === null ? 'minutes' : defaultTimeUnit(step.durationSeconds),
  );

  /** A distance part's stored time is always the one its distance and speed give. */
  const save = (next: WorkoutStep) =>
    onChange(next.distanceMiles !== undefined ? { ...next, durationSeconds: partSeconds(next) } : next);

  const changeUnit = (nextUnit: Unit) => {
    setUnit(nextUnit);
    if (nextUnit === 'miles') {
      const miles = partMiles(step);
      save({ ...step, durationSeconds: null, distanceMiles: miles === null ? undefined : Math.max(0.01, Math.round(miles * 100) / 100) });
    } else if (unit === 'miles') {
      onChange({ ...step, durationSeconds: partSeconds(step), distanceMiles: undefined });
    }
  };

  const changeAmount = (raw: string) => {
    if (unit === 'miles') {
      const miles = parse(raw, MAX_DISTANCE_MILES);
      save({ ...step, distanceMiles: miles, durationSeconds: null });
      return;
    }
    const value = parse(raw, MAX_CARDIO_PART_SECONDS);
    const seconds =
      value === undefined ? null : Math.min(MAX_CARDIO_PART_SECONDS, Math.max(1, Math.round(unit === 'minutes' ? value * 60 : value)));
    onChange({ ...step, durationSeconds: seconds });
  };

  const amount =
    unit === 'miles'
      ? (step.distanceMiles ?? '')
      : step.durationSeconds === null
        ? ''
        : secondsToUnitValue(step.durationSeconds, unit);

  const miles = partMiles(step);
  const seconds = partSeconds(step);
  const summary = !step.speedMph
    ? unit === 'miles'
      ? 'Add a speed to get the time.'
      : 'Add a speed to see the distance.'
    : [
        formatPace(step.speedMph),
        unit === 'miles' ? (seconds === null ? '' : `takes ${formatDuration(seconds)}`) : miles === null ? '' : formatMiles(miles),
      ]
        .filter(Boolean)
        .join(' · ');

  return (
    <>
      <div className="flex items-center gap-1">
        <input
          aria-label={unit === 'miles' ? 'Distance in miles' : unit === 'minutes' ? 'Duration in minutes' : 'Duration in seconds'}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={amount}
          placeholder="—"
          onChange={(e) => changeAmount(e.target.value)}
          className={INPUT}
        />
        <select
          aria-label="Amount unit"
          value={unit}
          onChange={(e) => changeUnit(e.target.value as Unit)}
          className="focus-ring rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
        >
          <option value="minutes">min</option>
          <option value="seconds">sec</option>
          <option value="miles">mi</option>
        </select>
      </div>

      <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-1 text-xs text-text-muted">
          <input
            aria-label="Speed in miles per hour"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.1"
            value={step.speedMph ?? ''}
            placeholder="—"
            onChange={(e) => save({ ...step, speedMph: parse(e.target.value, MAX_SPEED_MPH) })}
            className={INPUT}
          />
          mph
        </label>

        <label className="flex items-center gap-1 text-xs text-text-muted">
          Incline
          <input
            aria-label="Incline percent"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.5"
            value={step.inclinePct ?? ''}
            placeholder="—"
            onChange={(e) => onChange({ ...step, inclinePct: parse(e.target.value, MAX_INCLINE_PCT, true) })}
            className={INPUT}
          />
          %
        </label>
      </div>

      <p className="w-full text-xs text-text-muted">{summary}</p>
    </>
  );
}
