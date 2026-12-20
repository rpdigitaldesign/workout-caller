import { v4 as uuid } from 'uuid';
import type { Workout, WorkoutBlock, WorkoutStep } from './schema';

/**
 * The shape workouts had before blocks existed, still used where only a single list makes
 * sense: converting old saved data, and the AI features (which only understand one list).
 * The last step's `restAfterSeconds` is the one-time rest before the cool-down.
 */
export interface FlatWorkout extends Omit<Workout, 'blocks'> {
  rounds: number;
  roundRestSeconds: number | null;
  steps: WorkoutStep[];
}

/** A one-block workout from the flat shape. Playback is identical to the old behaviour. */
export function fromFlat(flat: FlatWorkout, block: { id?: string; name?: string | null } = {}): Workout {
  const { rounds, roundRestSeconds, steps, ...rest } = flat;
  return {
    ...rest,
    blocks: [
      {
        id: block.id ?? uuid(),
        name: block.name ?? null,
        rounds,
        roundRestSeconds,
        restAfterSeconds: steps[steps.length - 1]?.restAfterSeconds ?? null,
        steps,
      },
    ],
  };
}

/** The flat shape of a ONE-block workout; null if it has several blocks (no flat equivalent). */
export function toFlat(workout: Workout): FlatWorkout | null {
  const [block, ...others] = workout.blocks;
  if (!block || others.length > 0) return null;
  const { blocks: _blocks, ...rest } = workout;
  return {
    ...rest,
    rounds: block.rounds,
    roundRestSeconds: block.roundRestSeconds,
    steps: block.steps.map((s, i) => (i === block.steps.length - 1 ? { ...s, restAfterSeconds: block.restAfterSeconds } : s)),
  };
}

/** A new block for the editor, with one exercise slot filled in by the caller. */
export function newBlock(step: WorkoutStep): WorkoutBlock {
  return { id: uuid(), name: null, rounds: 1, roundRestSeconds: null, restAfterSeconds: 30, steps: [step] };
}

/** A copy of a block with fresh ids, so the copy's sets are tracked separately. */
export function duplicateBlock(block: WorkoutBlock): WorkoutBlock {
  return { ...block, id: uuid(), steps: block.steps.map((s) => ({ ...s, id: uuid() })) };
}

/** "3 rounds" for one block, "2 blocks" for several — the short line on cards and previews. */
export function describeStructure(workout: Workout): string {
  if (workout.blocks.length === 1) {
    const rounds = workout.blocks[0]!.rounds;
    if (workout.type === 'cardio' && rounds === 1 && workout.blocks[0]!.steps.length === 1) return 'Steady';
    return `${rounds} round${rounds === 1 ? '' : 's'}`;
  }
  return `${workout.blocks.length} blocks`;
}

/** Every exercise in every block, in order (not the warm-up or cool-down). */
export function mainSteps(workout: Workout): WorkoutStep[] {
  return workout.blocks.flatMap((b) => b.steps);
}
