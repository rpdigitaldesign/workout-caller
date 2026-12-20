import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { v4 as uuid } from 'uuid';

const completeWorkoutSession = vi.fn(async (..._args: unknown[]) => ({ synced: true }));
const saveActiveWorkout = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock('@/lib/offline/syncQueue', () => ({ completeWorkoutSession: (...a: unknown[]) => completeWorkoutSession(...a) }));
vi.mock('@/lib/offline/localStore', () => ({
  saveActiveWorkout: (...a: unknown[]) => saveActiveWorkout(...a),
  clearActiveWorkout: vi.fn(async () => undefined),
}));
vi.mock('@/lib/database/supabaseClient', () => ({ createSupabaseBrowserClient: () => ({}) }));
vi.mock('@/lib/database/sessions', () => ({ listRecentSetResultRows: vi.fn(async () => []) }));
vi.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => undefined }));
vi.mock('@/hooks/useIntervalAnnouncements', () => ({ useIntervalAnnouncements: () => undefined }));
vi.mock('@/lib/speech/speech', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/speech/speech')>()),
  speechController: { prime: vi.fn(), cancel: vi.fn(), speak: vi.fn(), updateSettings: vi.fn() },
}));
vi.mock('@/lib/audio/tones', () => ({ toneController: { init: vi.fn(), play: vi.fn() } }));

import { ActiveRun } from '@/components/workout-run/ActiveRun';
import { applyAdjustment, applyAdjustments, countRemaining } from '@/lib/workout/adjust';
import { WorkoutEngine, buildSegments } from '@/lib/workout/engine';
import type { Workout } from '@/lib/workout/schema';
import { fromFlat } from '@/lib/workout/blocks';

const SQUATS = uuid();
const PLANK = uuid();
function workout(rounds = 3): Workout {
  return fromFlat({
    title: 'Legs',
    rounds,
    roundRestSeconds: null,
    warmup: [],
    steps: [
      { id: SQUATS, name: 'Goblet squat', durationSeconds: null, reps: 10, restAfterSeconds: 60, weightLb: 40, notes: null, announce: null },
      { id: PLANK, name: 'Plank', durationSeconds: 30, reps: null, restAfterSeconds: 60, weightLb: null, notes: null, announce: null },
    ],
    cooldown: [],
    notes: null,
    tags: [],
  });
}

describe('applyAdjustment (pure)', () => {
  const segs = buildSegments(workout(3));
  const firstSquat = segs.findIndex((s) => s.stepId === SQUATS);

  it('changes only later rounds of that exercise', () => {
    const out = applyAdjustment(segs, { stepId: SQUATS, afterIndex: firstSquat, reps: 8, durationSeconds: null, weightLb: 50 });
    const squats = out.filter((s) => s.stepId === SQUATS);
    expect(squats.map((s) => [s.reps, s.weightLb])).toEqual([[10, 40], [8, 50], [8, 50]]);
    expect(out.filter((s) => s.stepId === PLANK).every((s) => s.durationSeconds === 30 && s.weightLb === null)).toBe(true);
    expect(segs.filter((s) => s.stepId === SQUATS).map((s) => s.weightLb)).toEqual([40, 40, 40]); // input untouched
  });

  it('never turns reps into time or the reverse', () => {
    const out = applyAdjustment(segs, { stepId: SQUATS, afterIndex: -1, reps: 8, durationSeconds: 99, weightLb: null });
    expect(out.filter((s) => s.stepId === SQUATS).every((s) => s.durationSeconds === null && s.reps === 8)).toBe(true);
    const plank = applyAdjustment(segs, { stepId: PLANK, afterIndex: -1, reps: 5, durationSeconds: 45, weightLb: null });
    expect(plank.filter((s) => s.stepId === PLANK).every((s) => s.reps === null && s.durationSeconds === 45)).toBe(true);
  });

  it('counts the sets still to come and applies several adjustments in order', () => {
    expect(countRemaining(segs, SQUATS, firstSquat)).toBe(2);
    expect(countRemaining(segs, SQUATS, segs.length)).toBe(0);
    const twice = applyAdjustments(segs, [
      { stepId: SQUATS, afterIndex: firstSquat, reps: 8, durationSeconds: null, weightLb: 50 },
      { stepId: SQUATS, afterIndex: segs.findIndex((s, i) => i > firstSquat && s.stepId === SQUATS), reps: 6, durationSeconds: null, weightLb: 55 },
    ]);
    expect(twice.filter((s) => s.stepId === SQUATS).map((s) => [s.reps, s.weightLb])).toEqual([[10, 40], [8, 50], [6, 55]]);
  });
});

describe('engine.adjustRemaining', () => {
  it('shows the new plan on later sets without disturbing the running timer', () => {
    const T0 = 1_700_000_000_000;
    const engine = new WorkoutEngine(workout(2), { getReadySeconds: 0 });
    let snap = engine.start(T0);
    expect(snap.currentSegment?.name).toBe('Goblet squat');
    snap = engine.advanceManualStep(T0 + 5000); // into the rest after round 1
    expect(snap.state).toBe('rest');
    const endBefore = snap.targetEndTimestamp;
    snap = engine.adjustRemaining({ stepId: SQUATS, afterIndex: 0, reps: 8, durationSeconds: null, weightLb: 50 }, T0 + 6000);
    expect(snap.targetEndTimestamp).toBe(endBefore);
    expect(snap.nextExercise?.name).toBe('Plank');
    snap = engine.tick(T0 + 5000 + 60_000 + 30_000 + 1); // rest, then plank, into round 2 squats
    expect(snap.currentSegment).toMatchObject({ name: 'Goblet squat', reps: 8, weightLb: 50, roundNumber: 2 });
  });
});

async function startAndReachFirstRest() {
  fireEvent.click(screen.getByRole('button', { name: 'Start Workout' }));
  const next = await screen.findByRole('button', { name: 'Next' });
  await act(async () => fireEvent.click(next));
  await screen.findByText('Rest');
}

beforeEach(() => {
  completeWorkoutSession.mockClear();
  saveActiveWorkout.mockClear();
  window.localStorage.setItem('workout-caller:get-ready-seconds', '0');
});

describe('Changing the remaining rounds during the rest', () => {
  it('offers the change after round 1, applies it, and records it for the unlogged sets', async () => {
    render(<ActiveRun runId="r" workout={workout(2)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    await startAndReachFirstRest();

    // Log what round 1 really was, then change the next round.
    fireEvent.click(screen.getByRole('button', { name: 'Lower weight by 5 pounds' })); // 40 -> 35 logged for round 1
    fireEvent.click(screen.getByRole('button', { name: 'Change next round' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((screen.getByLabelText('Reps') as HTMLInputElement).value).toBe('10');
    expect((screen.getByLabelText('Weight') as HTMLInputElement).value).toBe('40');
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Weight'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /^Apply/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // The adjustment is saved with the recovery record.
    await waitFor(() => {
      const last = saveActiveWorkout.mock.calls.at(-1)![0] as { adjustments?: unknown[] };
      expect(last.adjustments).toHaveLength(1);
    });

    // Skip through the rest and Plank (no rest between rounds); round 2 squats now show 8 reps at 50 lb.
    fireEvent.click(screen.getByRole('button', { name: 'Skip' })); // rest -> plank
    fireEvent.click(screen.getByRole('button', { name: 'Skip' })); // plank -> squats round 2
    expect(await screen.findByLabelText('Planned weight 50 lb')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
    // Finish without logging round 2: it is recorded at the NEW planned weight, round 1 at what was logged.
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Next' })));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' })); // rest -> plank
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Skip' }))); // plank -> done
    await waitFor(() => expect(completeWorkoutSession).toHaveBeenCalledTimes(1));
    const input = completeWorkoutSession.mock.calls[0]![1] as { setResults: Array<{ round: number; weightLb: number }> };
    expect(input.setResults.map((r) => [r.round, r.weightLb])).toEqual([[1, 35], [2, 50]]);
  });

  it('does not offer the change when no rounds remain', async () => {
    render(<ActiveRun runId="r" workout={workout(1)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    await startAndReachFirstRest();
    expect(screen.queryByRole('button', { name: /^Change next/ })).toBeNull();
  });

  it('Cancel leaves the plan alone', async () => {
    render(<ActiveRun runId="r" workout={workout(2)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    await startAndReachFirstRest();
    fireEvent.click(screen.getByRole('button', { name: 'Change next round' }));
    fireEvent.change(screen.getByLabelText('Weight'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByLabelText('Planned weight 40 lb')).toBeTruthy();
  });
});

describe('Back from the Start Workout screen', () => {
  it('shows a Back control before the workout starts', () => {
    render(<ActiveRun runId="r" workout={workout(1)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    expect(screen.getByRole('button', { name: /^Back/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start Workout' }));
    expect(screen.queryByRole('button', { name: /^Back/ })).toBeNull();
  });
});
