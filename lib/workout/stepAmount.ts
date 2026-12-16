import { LIMITS } from './schema';

/** The unit an exercise's amount is typed in. Stored data is always reps or whole seconds. */
export type AmountUnit = 'reps' | 'seconds' | 'minutes';

/**
 * Which time unit to show for a stored duration. Minutes for anything that is a whole or
 * half minute and at least a minute (60 s -> "1 min", 150 s -> "2.5 min"); seconds otherwise
 * (30 s stays "30 sec", 45 s stays "45 sec").
 */
export function defaultTimeUnit(seconds: number | null): 'seconds' | 'minutes' {
  return seconds !== null && seconds >= 60 && seconds % 30 === 0 ? 'minutes' : 'seconds';
}

/** The number to show in the box for a stored duration in the given unit (minutes rounded to 2 places). */
export function secondsToUnitValue(seconds: number, unit: 'seconds' | 'minutes'): number {
  return unit === 'minutes' ? Math.round((seconds / 60) * 100) / 100 : seconds;
}

/** Typed amount -> stored whole seconds (at least 1, never above the per-step cap). Null for blank/invalid. */
export function unitValueToSeconds(value: number, unit: 'seconds' | 'minutes'): number | null {
  if (!Number.isFinite(value)) return null;
  const seconds = Math.round(unit === 'minutes' ? value * 60 : value);
  return Math.min(LIMITS.MAX_STEP_SECONDS, Math.max(1, seconds));
}
