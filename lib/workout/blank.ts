import { v4 as uuid } from 'uuid';
import type { Workout } from './schema';
import { newBlock } from './blocks';

export function blankWorkout(): Workout {
  return {
    title: '',
    warmup: [],
    blocks: [
      newBlock({
        id: uuid(),
        name: '',
        durationSeconds: 30,
        reps: null,
        restAfterSeconds: 30,
        weightLb: null,
        notes: null,
        announce: null,
      }),
    ],
    cooldown: [],
    notes: null,
    tags: [],
  };
}
