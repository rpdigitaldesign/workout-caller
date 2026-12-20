import { v4 as uuid } from 'uuid';
import { formatDuration } from './duration';
import { newBlock } from './blocks';
import { workoutType } from './types';
import type { PerformedLeg, Workout, WorkoutStep, WorkoutType } from './schema';

/**
 * Treadmill cardio. A cardio "part" is an ordinary workout step with a speed (mph), an
 * optional incline, and either a time or a distance. A distance part's time is always
 * worked out from its distance and speed, never stored as the source of truth.
 */

export type CardioStyle = 'steady' | 'interval';

interface PartLike {
  durationSeconds: number | null;
  speedMph?: number | null;
  inclinePct?: number | null;
  distanceMiles?: number | null;
}

export function isCardioPart(part: PartLike): boolean {
  return (part.speedMph ?? null) !== null || (part.inclinePct ?? null) !== null || (part.distanceMiles ?? null) !== null;
}

/** How long a part lasts; null if it can't be known (no time, or a distance without a speed). */
export function partSeconds(part: PartLike): number | null {
  if ((part.distanceMiles ?? null) === null) return part.durationSeconds;
  return part.speedMph ? Math.max(1, Math.round((part.distanceMiles! / part.speedMph) * 3600)) : null;
}

/** How far a part goes; null if it has no speed to work it out from. */
export function partMiles(part: PartLike): number | null {
  if ((part.distanceMiles ?? null) !== null) return part.distanceMiles!;
  return part.speedMph && part.durationSeconds ? (part.speedMph * part.durationSeconds) / 3600 : null;
}

/** Total distance over `parts`. `partial` means some had no speed, so the true total is more. */
export function totalMiles(parts: PartLike[]): { miles: number; partial: boolean } {
  let miles = 0;
  let partial = false;
  for (const part of parts) {
    const m = partMiles(part);
    if (m === null) partial = true;
    else miles += m;
  }
  return { miles, partial };
}

export function formatMiles(miles: number): string {
  return `${miles.toFixed(2)} mi`;
}

export function formatSpeed(mph: number): string {
  return `${Number.isInteger(mph) ? mph.toFixed(1) : mph} mph`;
}

/** Minutes per mile for a speed, e.g. 3.4 mph -> "17:39 /mi". */
export function formatPace(mph: number): string {
  return `${formatDuration(3600 / mph)} /mi`;
}

export function formatIncline(pct: number): string {
  return `${pct}% incline`;
}

export function spokenSpeed(mph: number): string {
  return `${mph} ${mph === 1 ? 'mile' : 'miles'} per hour`;
}

export function spokenIncline(pct: number): string {
  return `incline ${pct} percent`;
}

export function spokenMiles(miles: number): string {
  return `${Math.round(miles * 100) / 100} ${miles === 1 ? 'mile' : 'miles'}`;
}

/** 90 -> "1 minute 30 seconds". */
export function spokenTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return [m ? `${m} minute${m === 1 ? '' : 's'}` : '', s || !m ? `${s} second${s === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
}

/** Steady state is one part done once; anything else is intervals. */
export function cardioStyle(workout: Workout): CardioStyle {
  const [block, ...others] = workout.blocks;
  return block && others.length === 0 && block.rounds === 1 && block.steps.length === 1 ? 'steady' : 'interval';
}

/** A new part. Speed is left empty on purpose: only you know your speeds. */
export function cardioPart(name: string, seconds: number): WorkoutStep {
  return { id: uuid(), name, durationSeconds: seconds, reps: null, restAfterSeconds: null, weightLb: null, notes: null, announce: null };
}

/** The main section for a style: one steady part, or Run + Walk repeated. */
export function cardioMain(style: CardioStyle): Workout['blocks'] {
  if (style === 'steady') return [{ ...newBlock(cardioPart('Steady', 20 * 60)), restAfterSeconds: null }];
  const run = cardioPart('Run', 60);
  return [{ ...newBlock(run), rounds: 5, restAfterSeconds: null, steps: [run, cardioPart('Walk', 120)] }];
}

/** Nothing worth keeping yet: the single empty slot of a brand-new workout. */
export function isUntouched(workout: Workout): boolean {
  const [block, ...others] = workout.blocks;
  return (
    workout.warmup.length === 0 &&
    workout.cooldown.length === 0 &&
    others.length === 0 &&
    block?.rounds === 1 &&
    block.steps.length === 1 &&
    block.steps[0]!.name === ''
  );
}

/** Replaces the exercises with a starting cardio setup; title, notes and tags stay. */
export function asCardio(workout: Workout): Workout {
  return {
    ...workout,
    type: 'cardio',
    warmup: [cardioPart('Warm-up', 5 * 60)],
    blocks: cardioMain('steady'),
    cooldown: [cardioPart('Cool-down', 5 * 60)],
  };
}

/** Turns cardio parts into ordinary timed exercises, dropping speed, incline and distance. */
export function asNonCardio(workout: Workout, type: Exclude<WorkoutType, 'cardio'>): Workout {
  const plain = (step: WorkoutStep): WorkoutStep => {
    const { speedMph: _speed, inclinePct: _incline, distanceMiles: _distance, ...rest } = step;
    return { ...rest, durationSeconds: step.reps !== null ? null : Math.min(partSeconds(step) ?? 60, 3600) };
  };
  return {
    ...workout,
    type,
    warmup: workout.warmup.map(plain),
    cooldown: workout.cooldown.map(plain),
    blocks: workout.blocks.map((b) => ({ ...b, steps: b.steps.map(plain) })),
  };
}

export function hasCardioSettings(workout: Workout): boolean {
  return [...workout.warmup, ...workout.blocks.flatMap((b) => b.steps), ...workout.cooldown].some(isCardioPart);
}

export function isCardioWorkout(workout: Workout): boolean {
  return workoutType(workout) === 'cardio';
}

export interface PerformedGroup {
  name: string;
  speedMph: number | null;
  inclinePct: number | null;
  /** How many times this exact part was done. */
  count: number;
  seconds: number;
  miles: number | null;
}

/**
 * What was actually done, combining repeats of the same part at the same speed and incline
 * (so eight rounds of run/walk read as two lines), in the order first done.
 */
export function groupPerformed(legs: PerformedLeg[]): PerformedGroup[] {
  const groups = new Map<string, PerformedGroup>();
  for (const leg of legs) {
    const key = JSON.stringify([leg.origin, leg.name, leg.speedMph, leg.inclinePct]);
    const group = groups.get(key) ?? {
      name: leg.name,
      speedMph: leg.speedMph,
      inclinePct: leg.inclinePct,
      count: 0,
      seconds: 0,
      miles: leg.speedMph === null ? null : 0,
    };
    group.count += 1;
    group.seconds += leg.seconds;
    if (leg.speedMph !== null) group.miles = (group.miles ?? 0) + (leg.speedMph * leg.seconds) / 3600;
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function performedMiles(legs: PerformedLeg[]): { miles: number; partial: boolean } {
  return totalMiles(legs.map((l) => ({ durationSeconds: l.seconds, speedMph: l.speedMph })));
}
