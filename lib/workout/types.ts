import type { Workout, WorkoutType } from './schema';

/** A workout's type; one saved before types existed is a strength workout. */
export function workoutType(workout: Pick<Workout, 'type'>): WorkoutType {
  return workout.type ?? 'strength';
}

/** AI changes are offered for plain strength workouts with a single block, for now. */
export function canAiModify(workout: Workout): boolean {
  return workout.blocks.length === 1 && workoutType(workout) === 'strength';
}

/**
 * How each type looks. Colour is never the only signal: the label is always shown or read out.
 * Class names are written in full so Tailwind generates them.
 */
export const TYPE_STYLE: Record<WorkoutType, { label: string; text: string; dot: string; stripe: string }> = {
  strength: { label: 'Strength', text: 'text-strength', dot: 'bg-strength', stripe: 'border-l-4 border-l-strength' },
  stretch: { label: 'Stretch', text: 'text-stretch', dot: 'bg-stretch', stripe: 'border-l-4 border-l-stretch' },
  cardio: { label: 'Cardio', text: 'text-cardio', dot: 'bg-cardio', stripe: 'border-l-4 border-l-cardio' },
};
