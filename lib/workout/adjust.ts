import type { Segment } from './engine';

/**
 * A change made during a workout to the plan for the rounds still to come of one exercise
 * (e.g. "after round 1, do 50 lb for 8 reps from now on"). Only segments AFTER `afterIndex`
 * in the run change, so the set you just did and everything before it stay as they were.
 *
 * `reps` and `durationSeconds` only take effect on a segment that already has that kind of
 * amount, so an adjustment can never turn a reps exercise into a timed one (or the reverse).
 */
export interface RemainingAdjustment {
  stepId: string;
  /** Index in the run's segment list of the set this change was made after. */
  afterIndex: number;
  reps: number | null;
  durationSeconds: number | null;
  weightLb: number | null;
}

/** Whether `segment` is a later occurrence of the exercise the adjustment is for. */
function isAffected(segment: Segment, index: number, adjustment: RemainingAdjustment): boolean {
  return segment.kind === 'exercise' && segment.stepId === adjustment.stepId && index > adjustment.afterIndex;
}

/** How many more rounds of this exercise are still to come after `afterIndex` (left + right count once). */
export function countRemaining(segments: Segment[], stepId: string, afterIndex: number): number {
  const probe = { stepId, afterIndex, reps: null, durationSeconds: null, weightLb: null };
  const rounds = new Set(segments.filter((s, i) => isAffected(s, i, probe)).map((s) => `${s.origin}:${s.roundNumber ?? 0}`));
  return rounds.size;
}

/** Returns a new segment list with the adjustment applied; never changes the input. */
export function applyAdjustment(segments: Segment[], adjustment: RemainingAdjustment): Segment[] {
  return segments.map((segment, index) =>
    isAffected(segment, index, adjustment)
      ? {
          ...segment,
          reps: segment.reps !== null ? adjustment.reps : segment.reps,
          durationSeconds: segment.durationSeconds !== null ? adjustment.durationSeconds : segment.durationSeconds,
          weightLb: adjustment.weightLb,
        }
      : segment,
  );
}

/** Applies several adjustments in the order they were made (later ones win). */
export function applyAdjustments(segments: Segment[], adjustments: RemainingAdjustment[]): Segment[] {
  return adjustments.reduce(applyAdjustment, segments);
}
