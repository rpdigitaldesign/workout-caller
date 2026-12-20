import { get, set, del } from 'idb-keyval';
import type { PerformedLeg, SetResult, Workout } from '@/lib/workout/schema';
import type { RemainingAdjustment } from '@/lib/workout/adjust';
import { migrateWorkout } from '@/lib/workout/migrate';

const ACTIVE_WORKOUT_KEY = 'workout-caller:active-workout';

/**
 * Enough state to reconstruct a paused WorkoutEngine after an accidental
 * reload — not the whole engine instance, just its serializable position.
 * Saved on every meaningful transition (not every 250ms tick) during a
 * run; cleared on completion or explicit discard.
 */
export interface ActiveWorkoutRecovery {
  /** The /workout/[runId]/run this recovery record belongs to — lets a plain
   * browser refresh on that same URL find and use this record directly,
   * without requiring the explicit `?recover=1` Home-banner entry point. */
  runId: string;
  workout: Workout;
  templateId: string | null;
  scheduledWorkoutId: string | null;
  getReadySeconds: number;
  segmentIndex: number;
  remainingMs: number | null;
  elapsedTotalMsAtSave: number;
  /** Weights logged so far this run (absent in records saved before weights existed). */
  setResults?: SetResult[];
  /** Changes made mid-workout to the rounds still to come (absent in records saved before this existed). */
  adjustments?: RemainingAdjustment[];
  /** Cardio only: what had been done when saved. */
  performed?: PerformedLeg[];
  legElapsedMs?: number;
  savedAt: string;
}

export async function saveActiveWorkout(state: ActiveWorkoutRecovery): Promise<void> {
  await set(ACTIVE_WORKOUT_KEY, state);
}

export async function loadActiveWorkout(): Promise<ActiveWorkoutRecovery | null> {
  const value = await get<ActiveWorkoutRecovery>(ACTIVE_WORKOUT_KEY);
  // A run saved before an app update may hold the workout in an older shape.
  return value ? { ...value, workout: migrateWorkout(value.workout) as Workout } : null;
}

export async function clearActiveWorkout(): Promise<void> {
  await del(ACTIVE_WORKOUT_KEY);
}
