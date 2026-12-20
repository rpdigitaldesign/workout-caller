import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const completeWorkoutSession = vi.fn(async (..._args: unknown[]) => ({ synced: true }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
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
import type { Workout } from '@/lib/workout/schema';
import { fromFlat } from '@/lib/workout/blocks';

function workout(weightLb: number | null): Workout {
  return fromFlat({
    title: 'Legs',
    rounds: 1,
    roundRestSeconds: null,
    warmup: [],
    steps: [
      { id: crypto.randomUUID(), name: 'Squats', durationSeconds: null, reps: 10, restAfterSeconds: null, weightLb, notes: null, announce: null },
    ],
    cooldown: [],
    notes: null,
    tags: [],
  });
}

async function runToEnd() {
  fireEvent.click(screen.getByRole('button', { name: 'Start Workout' }));
  // Wait out the get-ready countdown (set to 0 seconds below), then tap Next.
  const next = await screen.findByRole('button', { name: 'Next' });
  return next;
}

beforeEach(() => {
  completeWorkoutSession.mockClear();
  window.localStorage.setItem('workout-caller:get-ready-seconds', '0');
});

describe('Planned weight during a workout', () => {
  it('records the planned weight for a set when you log nothing', async () => {
    render(<ActiveRun runId="r" workout={workout(45)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    expect(screen.queryByLabelText('Planned weight 45 lb')).toBeNull(); // not shown before the workout starts
    const next = await runToEnd();
    expect(screen.getByLabelText('Planned weight 45 lb')).toBeTruthy(); // planned weight shown on the exercise screen
    await act(async () => fireEvent.click(next));
    await waitFor(() => expect(completeWorkoutSession).toHaveBeenCalledTimes(1));
    const input = completeWorkoutSession.mock.calls[0]![1] as { setResults: Array<{ name: string; weightLb: number; round: number | null }> };
    expect(input.setResults).toEqual([expect.objectContaining({ name: 'Squats', weightLb: 45, round: 1 })]);
  });

  it('keeps the weight you logged instead of the planned one', async () => {
    render(<ActiveRun runId="r" workout={workout(45)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    const next = await runToEnd();
    // The logger opens at the planned weight; lower it by 5 lb.
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('45');
    fireEvent.click(screen.getByRole('button', { name: 'Lower weight by 5 pounds' }));
    await act(async () => fireEvent.click(next));
    await waitFor(() => expect(completeWorkoutSession).toHaveBeenCalledTimes(1));
    const input = completeWorkoutSession.mock.calls[0]![1] as { setResults: Array<{ weightLb: number }> };
    expect(input.setResults.map((r) => r.weightLb)).toEqual([40]);
  });

  it('records nothing for an exercise with no planned weight and no log', async () => {
    render(<ActiveRun runId="r" workout={workout(null)} templateId={null} scheduledWorkoutId={null} isRecovery={false} userId="u1" />);
    const next = await runToEnd();
    await act(async () => fireEvent.click(next));
    await waitFor(() => expect(completeWorkoutSession).toHaveBeenCalledTimes(1));
    const input = completeWorkoutSession.mock.calls[0]![1] as { setResults: unknown[] };
    expect(input.setResults).toEqual([]);
  });
});
