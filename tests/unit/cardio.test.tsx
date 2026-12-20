import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

const completeWorkoutSession = vi.fn(async (..._args: unknown[]) => ({ synced: true }));
const speak = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock('@/lib/offline/syncQueue', () => ({ completeWorkoutSession: (...a: unknown[]) => completeWorkoutSession(...a) }));
vi.mock('@/lib/offline/localStore', () => ({
  saveActiveWorkout: vi.fn(async () => undefined),
  clearActiveWorkout: vi.fn(async () => undefined),
}));
vi.mock('@/lib/database/supabaseClient', () => ({ createSupabaseBrowserClient: () => ({}) }));
vi.mock('@/lib/database/sessions', () => ({ listRecentSetResultRows: vi.fn(async () => []) }));
vi.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => undefined }));
vi.mock('@/lib/speech/speech', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/speech/speech')>()),
  speechController: { prime: vi.fn(), cancel: vi.fn(), speak: (t: string) => speak(t), updateSettings: vi.fn() },
}));
vi.mock('@/lib/audio/tones', () => ({
  toneController: { init: vi.fn(), setEnabled: vi.fn(), playExerciseStart: vi.fn(), playRestStart: vi.fn(), playWorkoutComplete: vi.fn() },
}));

import { ActiveRun } from '@/components/workout-run/ActiveRun';
import { WorkoutEditor } from '@/components/editor/WorkoutEditor';
import { useIntervalAnnouncements } from '@/hooks/useIntervalAnnouncements';
import { buildSegments, WorkoutEngine, type TimerSnapshot } from '@/lib/workout/engine';
import { blankWorkout } from '@/lib/workout/blank';
import {
  asCardio,
  asNonCardio,
  cardioPart,
  cardioStyle,
  formatPace,
  groupPerformed,
  partSeconds,
  performedMiles,
  totalMiles,
} from '@/lib/workout/cardio';
import { buildHeadsUp, buildSegmentAnnouncement, DEFAULT_SPEECH_SETTINGS } from '@/lib/speech/speech';
import { canAiModify } from '@/lib/workout/types';
import { describeStructure } from '@/lib/workout/blocks';
import { WorkoutSchema, type Workout, type WorkoutStep } from '@/lib/workout/schema';

const part = (name: string, seconds: number, over: Partial<WorkoutStep> = {}): WorkoutStep => ({ ...cardioPart(name, seconds), ...over });

/** Run 60s @ 6 mph + Walk 120s @ 3 mph, `rounds` times. */
function intervals(rounds = 2): Workout {
  const base = asCardio(blankWorkout());
  return {
    ...base,
    title: 'Intervals',
    warmup: [],
    cooldown: [],
    blocks: [{ ...base.blocks[0]!, rounds, steps: [part('Run', 60, { speedMph: 6, inclinePct: 1 }), part('Walk', 120, { speedMph: 3 })] }],
  };
}
const steady = (over: Partial<WorkoutStep>): Workout => {
  const base = asCardio(blankWorkout());
  return { ...base, title: 'Steady', warmup: [], cooldown: [], blocks: [{ ...base.blocks[0]!, steps: [part('Steady', 1800, over)] }] };
};
const start = (workout: Workout) => {
  const engine = new WorkoutEngine(workout, { getReadySeconds: 0 });
  engine.start(0);
  return engine;
};
const change = (engine: WorkoutEngine, now: number, values: Record<string, number>) => {
  const snap = engine.getSnapshot(now);
  const current = snap.currentSegment!;
  const base = {
    speedMph: current.speedMph ?? null,
    inclinePct: current.inclinePct ?? null,
    durationSeconds: current.durationSeconds,
    distanceMiles: current.distanceMiles ?? null,
  };
  return engine.adjustRemaining(
    { stepId: current.stepId!, afterIndex: snap.segmentIndex, onlyIndex: snap.segmentIndex, reps: null, weightLb: null, ...base, ...values },
    now,
  );
};

describe('speed, time and distance', () => {
  it('works out the time for a distance, and the distance for a time', () => {
    expect(partSeconds(part('Walk', 1, { distanceMiles: 3, speedMph: 3.4 }))).toBe(3176); // 52:56
    expect(partSeconds(part('Walk', 1, { distanceMiles: 3 }))).toBeNull();
    expect(formatPace(3.4)).toBe('17:39 /mi');
    expect(totalMiles(buildSegments(intervals())).miles).toBeCloseTo(0.4, 5);
    expect(totalMiles([part('x', 60)])).toEqual({ miles: 0, partial: true });
  });

  it('a distance part plays as a timer of the right length, even if the stored time is stale', () => {
    const [segment] = buildSegments(steady({ distanceMiles: 2, speedMph: 4, durationSeconds: 5 }));
    expect(segment!.durationSeconds).toBe(1800);
  });

  it('a long part is allowed and saved cardio fields survive validation', () => {
    const w = steady({ durationSeconds: 2 * 3600, speedMph: 3, inclinePct: 0 });
    expect(WorkoutSchema.parse(w).blocks[0]!.steps[0]).toMatchObject({ durationSeconds: 7200, speedMph: 3, inclinePct: 0 });
  });

  it('names the style and keeps AI changes off', () => {
    expect(describeStructure(steady({}))).toBe('Steady');
    expect(cardioStyle(intervals())).toBe('interval');
    expect(canAiModify(intervals())).toBe(false);
  });

  it('switching back to strength drops the treadmill settings and keeps the times', () => {
    const plain = asNonCardio(steady({ distanceMiles: 1, speedMph: 6, durationSeconds: 600 }), 'strength');
    expect(plain.blocks[0]!.steps[0]).toEqual(expect.objectContaining({ durationSeconds: 600, reps: null }));
    expect(plain.blocks[0]!.steps[0]).not.toHaveProperty('speedMph');
    expect(plain.blocks[0]!.steps[0]).not.toHaveProperty('distanceMiles');
  });
});

describe('the record of what was done', () => {
  it('has every part, even when the screen was off for the whole run', () => {
    const done = start(intervals()).tick(1_000_000);
    expect(done.state).toBe('complete');
    expect(done.performed!.map((l) => [l.name, l.round, l.seconds])).toEqual([
      ['Run', 1, 60],
      ['Walk', 1, 120],
      ['Run', 2, 60],
      ['Walk', 2, 120],
    ]);
    expect(performedMiles(done.performed!).miles).toBeCloseTo(0.4, 5);
    expect(groupPerformed(done.performed!)).toEqual([
      expect.objectContaining({ name: 'Run', count: 2, seconds: 120, speedMph: 6 }),
      expect.objectContaining({ name: 'Walk', count: 2, seconds: 240 }),
    ]);
  });

  it('leaves out paused time, counts a skipped part only for what was done, and stops the clock at the end', () => {
    const engine = start(intervals(1));
    engine.pause(10_000);
    engine.resume(40_000);
    engine.skipForward(50_000); // 20 s of running
    engine.pause(60_000);
    const done = engine.endEarly(500_000);
    expect(done.performed!.map((l) => [l.name, l.seconds])).toEqual([
      ['Run', 20],
      ['Walk', 10],
    ]);
    expect(done.elapsedTotalMs).toBe(30_000);
    expect(engine.tick(900_000).elapsedTotalMs).toBe(30_000);
  });

  it('a distance part keeps its miles when the speed changes: less time left', () => {
    const engine = start(steady({ distanceMiles: 2, speedMph: 4, durationSeconds: 1800 }));
    const after = change(engine, 900_000, { speedMph: 5 }); // 1 mile done, 1 to go at 5 mph = 12 min
    expect(after.remainingMs).toBe(720_000);
    const done = engine.tick(5_000_000);
    expect(done.performed!.map((l) => [l.speedMph, l.seconds])).toEqual([
      [4, 900],
      [5, 720],
    ]);
    expect(performedMiles(done.performed!).miles).toBeCloseTo(2, 5);
  });

  it('a time part keeps its time when the speed changes, and can be made longer', () => {
    const engine = start(steady({ speedMph: 3 }));
    expect(change(engine, 600_000, { speedMph: 4 }).remainingMs).toBe(1_200_000);
    expect(change(engine, 600_000, { durationSeconds: 2400 }).remainingMs).toBe(1_800_000);
    engine.pause(600_000);
    expect(change(engine, 700_000, { durationSeconds: 900 }).remainingMs).toBe(300_000);
  });

  it('a change for later rounds leaves the part in progress alone', () => {
    const engine = start(intervals(3));
    const first = engine.getSnapshot(0);
    engine.adjustRemaining({ stepId: first.currentSegment!.stepId!, afterIndex: 0, reps: null, weightLb: null, speedMph: 7, durationSeconds: 90 }, 1_000);
    expect(engine.getSnapshot(1_000).currentSegment).toMatchObject({ speedMph: 6, durationSeconds: 60 });
    const done = engine.tick(5_000_000);
    expect(done.performed!.filter((l) => l.name === 'Run').map((l) => [l.speedMph, l.seconds])).toEqual([
      [6, 60],
      [7, 90],
      [7, 90],
    ]);
  });

  it("a 'just this time' change does not carry to later rounds", () => {
    const engine = start(intervals(3));
    change(engine, 1_000, { speedMph: 8 });
    const done = engine.tick(5_000_000);
    expect(done.performed!.filter((l) => l.name === 'Run').map((l) => l.speedMph)).toEqual([6, 8, 6, 6]);
  });

  it('survives a reload part-way through', () => {
    const before = start(steady({ speedMph: 3 }));
    change(before, 600_000, { speedMph: 4 });
    const saved = before.pause(900_000);
    const engine = new WorkoutEngine(steady({ speedMph: 4 }), { getReadySeconds: 0 });
    engine.restoreFromRecovery(
      {
        segmentIndex: saved.segmentIndex,
        remainingMs: saved.remainingMs,
        elapsedTotalMsAtSave: saved.elapsedTotalMs,
        performed: saved.performed,
        legElapsedMs: saved.legElapsedMs,
      },
      10_000_000,
    );
    engine.resume(10_000_000);
    const done = engine.tick(20_000_000);
    expect(done.performed!.map((l) => [l.speedMph, l.seconds])).toEqual([
      [3, 600],
      [4, 1200],
    ]);
  });

  it('keeps no record for a strength workout', () => {
    expect(start(blankWorkout()).tick(1_000_000).performed).toBeUndefined();
  });
});

describe('voice', () => {
  const [run, walk] = buildSegments(intervals());

  it('says speed, incline and time', () => {
    expect(buildSegmentAnnouncement(run!, DEFAULT_SPEECH_SETTINGS, walk!)).toBe('Run. 6 miles per hour, incline 1 percent. 1 minute.');
    const [far] = buildSegments(steady({ speedMph: 3, distanceMiles: 1.5 }));
    expect(buildSegmentAnnouncement(far!, DEFAULT_SPEECH_SETTINGS, null)).toBe('Steady. 3 miles per hour. 1.5 miles.');
  });

  it('warns before a change, but not when nothing changes or outside cardio', () => {
    expect(buildHeadsUp(run!, walk!)).toBe('In 10 seconds: Walk, 3 miles per hour.');
    expect(buildHeadsUp(run!, null)).toBe('10 seconds left.');
    expect(buildHeadsUp(run!, run!)).toBe('');
    const [plain] = buildSegments(blankWorkout());
    expect(buildHeadsUp(plain!, plain!)).toBe('');
  });

  it('speaks the warning once at 10 seconds, and a speed change as it happens', () => {
    speak.mockClear();
    const engine = start(intervals());
    const { rerender } = renderHook(({ s }: { s: TimerSnapshot }) => useIntervalAnnouncements(s, DEFAULT_SPEECH_SETTINGS, false), {
      initialProps: { s: engine.tick(0) },
    });
    rerender({ s: engine.tick(49_500) });
    rerender({ s: engine.tick(50_100) });
    rerender({ s: engine.tick(51_200) });
    const warnings = () => speak.mock.calls.filter(([t]) => String(t).startsWith('In 10 seconds'));
    expect(warnings()).toHaveLength(1);
    rerender({ s: change(engine, 52_000, { speedMph: 6.5 }) });
    expect(speak.mock.calls.at(-1)![0]).toBe('6.5 miles per hour, incline 1 percent.');
  });
});

describe('a cardio run on screen', () => {
  beforeEach(() => {
    completeWorkoutSession.mockClear();
    window.localStorage.setItem('workout-caller:get-ready-seconds', '0');
  });

  it('offers a speed change instead of weights, and saves what was done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ActiveRun runId="r" workout={intervals()} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    expect(screen.getByText(/0\.40 mi/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start Workout' }));
    await screen.findByLabelText('Speed 6.0 mph');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('1% incline · 10:00 /mi')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Change speed or incline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raise speed' }));
    expect((screen.getByRole('textbox', { name: 'Speed' }) as HTMLInputElement).value).toBe('6.1');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' })); // default: now and later
    expect(screen.getByLabelText('Speed 6.1 mph')).toBeTruthy();

    for (let i = 0; i < 4; i++) {
      await act(async () => vi.advanceTimersByTime(30_000));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Skip' })));
    }
    await waitFor(() => expect(completeWorkoutSession).toHaveBeenCalledTimes(1));
    const input = completeWorkoutSession.mock.calls[0]![1] as { performed?: Array<{ name: string; speedMph: number }>; setResults: unknown[] };
    expect(input.setResults).toHaveLength(0);
    expect(input.performed!.map((l) => [l.name, l.speedMph])).toEqual([
      ['Run', 6.1],
      ['Walk', 3],
      ['Run', 6.1],
      ['Walk', 3],
    ]);
    expect(screen.getByText(/^0\.\d\d mi$/)).toBeTruthy();
    vi.useRealTimers();
  });
});

describe('the cardio editor', () => {
  let latest: Workout;
  function Harness({ initial }: { initial: Workout }) {
    const [value, setValue] = useState(initial);
    latest = value;
    return <WorkoutEditor value={value} onChange={setValue} />;
  }
  const inSteady = () => within(screen.getByRole('heading', { name: 'Steady state' }).closest('section')!);

  it('sets up a new workout as warm-up, steady part and cool-down', () => {
    render(<Harness initial={blankWorkout()} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Cardio' }));
    expect(latest.type).toBe('cardio');
    expect([latest.warmup[0]!.name, latest.blocks[0]!.steps[0]!.name, latest.cooldown[0]!.name]).toEqual(['Warm-up', 'Steady', 'Cool-down']);
    expect(latest.blocks[0]!.steps[0]!.speedMph).toBeUndefined();
    expect(inSteady().queryByRole('button', { name: 'Delete step' })?.className).toContain('hidden');
    expect(screen.queryByLabelText('Planned weight in pounds')).toBeNull();
    expect(inSteady().queryByRole('button', { name: '+ Add' })).toBeNull();
  });

  it('asks before replacing exercises', () => {
    const named = blankWorkout();
    named.blocks[0]!.steps[0]!.name = 'Squat';
    render(<Harness initial={named} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Cardio' }));
    expect(latest.type).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(latest.type).toBe('cardio');
  });

  it('shows the distance for a time, then the time for a distance', () => {
    render(<Harness initial={asCardio(blankWorkout())} />);
    fireEvent.change(inSteady().getByLabelText('Speed in miles per hour'), { target: { value: '3.4' } });
    expect(inSteady().getByText('17:39 /mi · 1.13 mi')).toBeTruthy();
    fireEvent.change(inSteady().getByLabelText('Amount unit'), { target: { value: 'miles' } });
    fireEvent.change(inSteady().getByLabelText('Distance in miles'), { target: { value: '3' } });
    expect(latest.blocks[0]!.steps[0]).toMatchObject({ distanceMiles: 3, durationSeconds: 3176, speedMph: 3.4 });
    expect(inSteady().getByText('17:39 /mi · takes 52:56')).toBeTruthy();
    fireEvent.change(inSteady().getByLabelText('Speed in miles per hour'), { target: { value: '6' } });
    expect(latest.blocks[0]!.steps[0]!.durationSeconds).toBe(1800);
  });

  it('switches to intervals as Run + Walk with rounds, and asks before going back', () => {
    render(<Harness initial={asCardio(blankWorkout())} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Intervals' }));
    expect(latest.blocks[0]!.rounds).toBe(5);
    expect(latest.blocks[0]!.steps.map((s) => s.name)).toEqual(['Run', 'Walk']);
    expect(screen.queryByLabelText('Round rest (sec)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ Add block' }));
    expect(latest.blocks[1]!.restAfterSeconds).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Steady state' }));
    expect(latest.blocks).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(latest.blocks).toHaveLength(1);
    expect(latest.blocks[0]!.steps).toHaveLength(1);
  });
});
