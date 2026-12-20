import { beforeEach, describe, expect, it, vi } from 'vitest';
import { v4 as uuid } from 'uuid';

const store = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => void store.set(k, v),
  del: async (k: string) => void store.delete(k),
}));

import { loadActiveWorkout, saveActiveWorkout } from '@/lib/offline/localStore';
import { loadDraft } from '@/lib/workout/draftStore';
import { buildSegments } from '@/lib/workout/engine';

/** A workout as this app stored it before blocks existed. */
const before = () => ({
  title: 'Old', rounds: 2, roundRestSeconds: 20, warmup: [], cooldown: [], notes: null, tags: [],
  steps: [{ id: uuid(), name: 'Squats', durationSeconds: 30, reps: null, restAfterSeconds: null, weightLb: null, notes: null, announce: null }],
});

beforeEach(() => {
  store.clear();
  window.sessionStorage.clear();
});

describe('things saved on the device before an app update', () => {
  it('an interrupted run can still be resumed', async () => {
    await saveActiveWorkout({
      runId: 'r', workout: before() as never, templateId: null, scheduledWorkoutId: null, getReadySeconds: 0,
      segmentIndex: 1, remainingMs: 1000, elapsedTotalMsAtSave: 31_000, savedAt: new Date().toISOString(),
    });
    const loaded = await loadActiveWorkout();
    expect(loaded!.workout.blocks).toHaveLength(1);
    expect(buildSegments(loaded!.workout)).toHaveLength(3); // same three intervals, so the saved position still fits
  });

  it('a draft still opens', () => {
    window.sessionStorage.setItem('workout-caller:draft:d', JSON.stringify({ workout: before(), source: 'manual' }));
    expect(loadDraft('d')!.workout.blocks[0]!.rounds).toBe(2);
  });
});
