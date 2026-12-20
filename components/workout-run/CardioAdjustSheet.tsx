'use client';

import { useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { Button } from '@/components/ui/Button';
import { Stepper } from './AdjustRemainingSheet';
import { formatMiles, formatPace, partSeconds } from '@/lib/workout/cardio';
import { formatDuration } from '@/lib/workout/duration';
import { MAX_CARDIO_PART_SECONDS, MAX_DISTANCE_MILES, MAX_INCLINE_PCT, MAX_SPEED_MPH } from '@/lib/workout/schema';
import type { Segment } from '@/lib/workout/engine';

export type CardioScope = 'now' | 'both' | 'later';

export interface CardioValues {
  speedMph: number | null;
  inclinePct: number | null;
  durationSeconds: number | null;
  distanceMiles: number | null;
}

/** Typed text -> a number in range, or `fallback` when blank or invalid. */
function read(text: string, max: number, fallback: number | null, allowZero = false): number | null {
  const n = Number(text.trim().replace(',', '.'));
  if (text.trim() === '' || !Number.isFinite(n) || n < 0 || (n === 0 && !allowZero)) return fallback;
  return Math.min(max, Math.round(n * 100) / 100);
}

/**
 * Change the speed, incline, or time/distance of the treadmill part being done: for right
 * now, for the rounds still to come, or both. Opens with the current plan filled in.
 */
export function CardioAdjustSheet({
  segment,
  later,
  onApply,
  onClose,
}: {
  segment: Segment;
  /** How many later rounds have this same part (0 for steady state). */
  later: number;
  onApply: (values: CardioValues, scope: CardioScope) => void;
  onClose: () => void;
}) {
  const byDistance = segment.distanceMiles != null;
  const minutes = segment.durationSeconds === null ? '' : String(Math.round((segment.durationSeconds / 60) * 100) / 100);
  const [speed, setSpeed] = useState(segment.speedMph == null ? '' : String(segment.speedMph));
  const [incline, setIncline] = useState(segment.inclinePct == null ? '' : String(segment.inclinePct));
  const [amount, setAmount] = useState(byDistance ? String(segment.distanceMiles) : minutes);
  const [scope, setScope] = useState<CardioScope>(later > 0 ? 'both' : 'now');

  const speedMph = read(speed, MAX_SPEED_MPH, segment.speedMph ?? null);
  const inclinePct = read(incline, MAX_INCLINE_PCT, segment.inclinePct ?? null, true);
  const distanceMiles = byDistance ? read(amount, MAX_DISTANCE_MILES, segment.distanceMiles!) : null;
  // Leave an untouched time exactly as it was, rather than re-rounding it through minutes.
  const typedMinutes = amount === minutes ? null : read(amount, MAX_CARDIO_PART_SECONDS / 60, null);
  const durationSeconds = byDistance
    ? partSeconds({ durationSeconds: null, distanceMiles, speedMph })
    : typedMinutes === null
      ? segment.durationSeconds
      : Math.max(1, Math.round(typedMinutes * 60));

  const laterLabel = later === 1 ? 'the next round' : `the next ${later} rounds`;

  return (
    <Sheet open title={`Change ${segment.name}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Stepper label="Speed" unit="mph" value={speed} step={0.1} roundTo={0.1} onChange={setSpeed} decimal />
        <Stepper label="Incline" unit="%" value={incline} step={0.5} onChange={setIncline} decimal />
        {byDistance ? (
          <Stepper label="Distance" unit="mi" value={amount} step={0.1} roundTo={0.01} onChange={setAmount} decimal />
        ) : (
          <Stepper label="Time" unit="min" value={amount} step={0.5} roundTo={0.01} onChange={setAmount} decimal />
        )}
        <p className="text-sm text-text-muted">
          {[
            speedMph ? formatPace(speedMph) : '',
            byDistance
              ? durationSeconds === null ? '' : `whole part takes ${formatDuration(durationSeconds)}`
              : speedMph && durationSeconds ? `whole part covers ${formatMiles((speedMph * durationSeconds) / 3600)}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {later > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm text-text-muted">Apply to</legend>
            {(
              [
                ['now', 'Just this time'],
                ['both', `Now and ${laterLabel}`],
                ['later', `Only ${laterLabel}`],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex min-h-9 items-center gap-2">
                <input type="radio" name="cardio-scope" checked={scope === value} onChange={() => setScope(value)} className="h-4 w-4 accent-accent" />
                {label}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      {/* Stays in reach while the fields above scroll (a landscape phone). */}
      <div className="sticky -bottom-5 -mb-5 mt-2 flex gap-3 bg-surface py-3">
        <Button variant="secondary" className="flex-1" onClick={onClose}>
          Cancel
        </Button>
        <Button className="flex-1" onClick={() => onApply({ speedMph, inclinePct, durationSeconds, distanceMiles }, scope)}>
          Apply
        </Button>
      </div>
    </Sheet>
  );
}
