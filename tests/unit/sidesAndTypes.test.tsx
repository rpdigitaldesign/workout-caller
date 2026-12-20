import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { v4 as uuid } from 'uuid';

const completeWorkoutSession = vi.fn(async (..._args: unknown[]) => ({ synced: true }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock('@/lib/offline/syncQueue', () => ({ completeWorkoutSession: (...a: unknown[]) => completeWorkoutSession(...a) }));
vi.mock('@/lib/offline/localStore', () => ({
  saveActiveWorkout: vi.fn(async () => undefined),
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
import { WorkoutEditor } from '@/components/editor/WorkoutEditor';
import { buildSegments } from '@/lib/workout/engine';
import { fromFlat } from '@/lib/workout/blocks';
import { countRemaining } from '@/lib/workout/adjust';
import { estimateWorkoutDuration } from '@/lib/workout/duration';
import { describeNextUp } from '@/lib/workout/nextUp';
import { resolveSetResults } from '@/lib/workout/setResults';
import { buildSegmentAnnouncement, DEFAULT_SPEECH_SETTINGS } from '@/lib/speech/speech';
import { canAiModify, workoutType } from '@/lib/workout/types';
import { GetReadyScreen } from '@/components/workout-run/GetReadyScreen';
import { PauseOverlay } from '@/components/workout-run/PauseOverlay';
import type { TimerSnapshot } from '@/lib/workout/engine';
import { buildCalendarItems } from '@/lib/calendar/items';
import { WorkoutSchema, type Workout, type WorkoutStep } from '@/lib/workout/schema';

const step = (over: Partial<WorkoutStep> = {}): WorkoutStep => ({
  id: uuid(), name: 'Quad stretch', durationSeconds: 30, reps: null, restAfterSeconds: 10, weightLb: null, notes: null, announce: null, ...over,
});
const workout = (steps: WorkoutStep[], rounds = 1, over: Partial<Workout> = {}): Workout => ({
  ...fromFlat({ title: 'W', rounds, roundRestSeconds: null, warmup: [], steps, cooldown: [], notes: null, tags: [] }),
  ...over,
});
const picture = (w: Workout) => buildSegments(w).map((s) => `${s.isSwitch ? 'switch' : s.kind}${s.side ? ` ${s.side}` : ''} ${s.durationSeconds ?? s.reps}`);

describe('both sides', () => {
  it('a timed exercise runs left, switch pause, right, then its rest', () => {
    const w = workout([step({ eachSide: true, switchSeconds: 7 }), step({ name: 'B' })]);
    expect(picture(w)).toEqual(['exercise left 30', 'switch 7', 'exercise right 30', 'rest 10', 'exercise 30']);
  });

  it('uses 5 seconds by default, and no pause when set to 0', () => {
    expect(picture(workout([step({ eachSide: true })]))).toEqual(['exercise left 30', 'switch 5', 'exercise right 30']);
    expect(picture(workout([step({ eachSide: true, switchSeconds: 0 })]))).toEqual(['exercise left 30', 'exercise right 30']);
  });

  it('a reps exercise is one screen that counts double in the estimate', () => {
    const w = workout([step({ durationSeconds: null, reps: 10, eachSide: true })]);
    expect(picture(w)).toEqual(['exercise each 10']);
    expect(estimateWorkoutDuration(w).totalSeconds).toBe(60);
  });

  it('counts left and right as one set, for rounds remaining and for saved weights', () => {
    const w = workout([step({ eachSide: true, weightLb: 20 })], 3);
    const segments = buildSegments(w);
    const stepId = w.blocks[0]!.steps[0]!.id;
    expect(countRemaining(segments, stepId, 2)).toBe(2); // after round 1's right side
    expect(resolveSetResults(segments, [], segments.length).map((r) => r.round)).toEqual([1, 2, 3]);
    // A weight the user typed for round 1 is also saved once, not once per side.
    const logged = [{ stepId, name: 'Quad stretch', origin: 'main' as const, round: 1, weightLb: 25 }];
    expect(resolveSetResults(segments, logged, segments.length).map((r) => r.weightLb)).toEqual([25, 20, 20]);
  });

  it('is spoken and previewed by side', () => {
    const segments = buildSegments(workout([step({ eachSide: true })]));
    const say = (i: number) => buildSegmentAnnouncement(segments[i]!, DEFAULT_SPEECH_SETTINGS, segments[i + 1] ?? null);
    expect([say(0), say(1), say(2)]).toEqual(['Quad stretch, left side. 30 seconds.', 'Switch sides.', 'Quad stretch, right side. 30 seconds.']);
    expect(describeNextUp({ nextSegment: segments[1]!, nextExercise: segments[2]! })).toBe('Switch sides 0:05, then Quad stretch (right) · 0:30');
    const reps = buildSegments(workout([step({ name: 'Lunges', durationSeconds: null, reps: 10, eachSide: true })]));
    expect(buildSegmentAnnouncement(reps[0]!, DEFAULT_SPEECH_SETTINGS, null)).toBe('Lunges. 10 reps each side.');
  });
});

describe('logging a both-sides set during a run', () => {
  beforeEach(() => {
    completeWorkoutSession.mockClear();
    window.localStorage.setItem('workout-caller:get-ready-seconds', '0');
  });

  it('is offered once, after the right side', async () => {
    const w = workout([step({ eachSide: true, weightLb: 20 }), step({ name: 'B' })]);
    render(<ActiveRun runId="r" workout={w} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Workout' }));
    await screen.findByText('left side');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('Switch sides')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('right side')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByRole('textbox')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Skip' })));
    await waitFor(() => expect(completeWorkoutSession).toHaveBeenCalledTimes(1));
    const input = completeWorkoutSession.mock.calls[0]![1] as { setResults: unknown[] };
    expect(input.setResults).toHaveLength(1);
  });
});

describe('workout types and the stretch editor', () => {
  let latest: Workout;
  function Harness({ initial }: { initial: Workout }) {
    const [value, setValue] = useState(initial);
    latest = value;
    return <WorkoutEditor value={value} onChange={setValue} />;
  }

  it('workouts saved without a type are strength, and calendar items carry the type', () => {
    expect(workoutType(workout([step()]))).toBe('strength');
    expect(WorkoutSchema.parse(workout([step()], 1, { type: 'stretch' })).type).toBe('stretch');
    const items = buildCalendarItems(
      [{ id: 's1', title: 'T', scheduledDate: '2026-12-21', scheduledTime: null, status: 'scheduled', sortOrder: null, workoutSnapshot: workout([step()], 1, { type: 'stretch' }) } as never],
      [],
    );
    expect(items.get('2026-12-21')![0]!.type).toBe('stretch');
  });

  it('AI changes are offered only for plain strength workouts', () => {
    expect(canAiModify(workout([step()]))).toBe(true);
    expect(canAiModify(workout([step()], 1, { type: 'stretch' }))).toBe(false);
  });

  it('says which side is coming on the Get Ready and Pause screens', () => {
    const [left, , right] = buildSegments(workout([step({ eachSide: true })]));
    const base = { state: 'paused', remainingMs: 3000 } as TimerSnapshot;
    render(<GetReadyScreen snapshot={{ ...base, nextSegment: left! }} />);
    render(<PauseOverlay snapshot={{ ...base, currentSegment: right! }} onResume={() => undefined} onEndEarly={() => undefined} />);
    expect(screen.getByText('First: Quad stretch (left)')).toBeTruthy();
    expect(screen.getByText('Quad stretch (right)')).toBeTruthy();
  });

  it('choosing Stretch hides reps and weight', () => {
    render(<Harness initial={workout([step()])} />);
    expect(screen.getByLabelText('Planned weight in pounds').closest('div')!.className).not.toContain('hidden');
    fireEvent.click(screen.getByRole('radio', { name: 'Stretch' }));
    expect(latest.type).toBe('stretch');
    expect(screen.getByLabelText('Planned weight in pounds').closest('div')!.className).toContain('hidden');
    expect(within(screen.getByLabelText('Amount unit')).queryByRole('option', { name: 'reps' })).toBeNull();
    expect(screen.getByLabelText('Notes for this stretch')).toBeTruthy();
  });

  it('never hides reps or a weight that are already set', () => {
    render(<Harness initial={workout([step({ durationSeconds: null, reps: 8, weightLb: 15 })], 1, { type: 'stretch' })} />);
    expect(screen.getByLabelText('Planned weight in pounds').closest('div')!.className).not.toContain('hidden');
    expect(screen.getByLabelText('Reps')).toBeTruthy();
  });

  it('keeps the weight box on a timed stretch that already has a weight', () => {
    render(<Harness initial={workout([step({ weightLb: 15 })], 1, { type: 'stretch' })} />);
    expect(screen.getByLabelText('Planned weight in pounds').closest('div')!.className).not.toContain('hidden');
  });

  it('turns on left & right with an editable switch pause', () => {
    render(<Harness initial={workout([step()])} />);
    fireEvent.click(screen.getByLabelText('Left & right'));
    expect(latest.blocks[0]!.steps[0]).toMatchObject({ eachSide: true, switchSeconds: 5 });
    fireEvent.change(screen.getByLabelText('Seconds to switch sides'), { target: { value: '8' } });
    expect(latest.blocks[0]!.steps[0]!.switchSeconds).toBe(8);
  });
});
