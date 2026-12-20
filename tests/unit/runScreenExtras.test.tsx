import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/hooks/useAuthUser', () => ({ useAuthUser: () => ({ id: 'user-1' }) }));
vi.mock('@/lib/database/supabaseClient', () => ({ createSupabaseBrowserClient: () => ({}) }));
vi.mock('@/lib/workout/draftStore', () => ({ saveDraft: vi.fn() }));
vi.mock('@/lib/database/scheduled', () => ({
  listScheduledWorkoutsOnDate: vi.fn(async () => [
    { id: 'sw-1', title: 'Leg day', status: 'scheduled', scheduledTime: null, templateId: null, workoutSnapshot: blank() },
  ]),
}));

import { TodayCard } from '@/components/home/TodayCard';
import { RestScreen } from '@/components/workout-run/RestScreen';
import { blankWorkout } from '@/lib/workout/blank';
import { buildSegmentAnnouncement, DEFAULT_SPEECH_SETTINGS, spokenWeight } from '@/lib/speech/speech';
import { formatSegmentDetail } from '@/lib/workout/nextUp';
import type { Segment, TimerSnapshot } from '@/lib/workout/engine';

function blank() {
  return { ...blankWorkout(), title: 'Leg day' };
}
const segment = (over: Partial<Segment> = {}): Segment => ({
  key: 'k', origin: 'main', kind: 'exercise', name: 'Goblet squat', durationSeconds: null, reps: 10, weightLb: 40, announce: null,
  stepId: 's', roundNumber: 1, blockNumber: 1, blockRounds: 1, blockName: null, ...over,
});

describe('Today card Edit button', () => {
  beforeEach(() => push.mockClear());

  it('opens the scheduled-workout editor and returns Home afterwards', async () => {
    render(<TodayCard />);
    const edit = await screen.findByRole('button', { name: 'Edit Leg day' });
    fireEvent.click(edit);
    expect(push).toHaveBeenCalledWith('/calendar/scheduled/sw-1?from=home');
  });

  it('still has the Start button', async () => {
    render(<TodayCard />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy());
  });
});

describe('Weights are spoken like reps', () => {
  it('adds the weight after the reps', () => {
    expect(buildSegmentAnnouncement(segment(), DEFAULT_SPEECH_SETTINGS, null)).toBe('Goblet squat. 10 reps. 40 pounds.');
  });

  it('adds the weight to a timed exercise, and to one with no amount', () => {
    expect(buildSegmentAnnouncement(segment({ reps: null, durationSeconds: 30 }), DEFAULT_SPEECH_SETTINGS, null)).toBe(
      'Goblet squat. 30 seconds. 40 pounds.',
    );
    expect(buildSegmentAnnouncement(segment({ reps: null }), DEFAULT_SPEECH_SETTINGS, null)).toBe('Goblet squat. 40 pounds.');
  });

  it('says nothing about weight when there is none, and keeps a custom phrase as written', () => {
    expect(buildSegmentAnnouncement(segment({ weightLb: null }), DEFAULT_SPEECH_SETTINGS, null)).toBe('Goblet squat. 10 reps.');
    expect(buildSegmentAnnouncement(segment({ announce: 'Go heavy' }), DEFAULT_SPEECH_SETTINGS, null)).toBe('Go heavy');
  });

  it('reads 1 as singular and halves as decimals', () => {
    expect(spokenWeight(1)).toBe('1 pound');
    expect(spokenWeight(27.5)).toBe('27.5 pounds');
  });
});

describe('Next block on the rest screen shows the weight', () => {
  it('formats "10 reps · 40 lb"', () => {
    expect(formatSegmentDetail(segment())).toBe('10 reps · 40 lb');
    expect(formatSegmentDetail(segment({ weightLb: null }))).toBe('10 reps');
    expect(formatSegmentDetail(segment({ reps: null, durationSeconds: 45 }))).toBe('0:45 · 40 lb');
  });

  it('renders it under the next exercise', () => {
    const rest = segment({ kind: 'rest', name: 'Rest', reps: null, durationSeconds: 30, weightLb: null, stepId: null });
    const snap = {
      state: 'rest', segmentIndex: 1, totalSegments: 3, roundNumber: 1, totalRounds: 2, blockNumber: 1, totalBlocks: 1, remainingMs: 30_000, targetEndTimestamp: null,
      elapsedTotalMs: 0, isManualAdvance: false, currentSegment: rest, nextSegment: segment(), nextExercise: segment(),
      previousSegment: null, prevAvailable: true, completionReason: null,
    } as TimerSnapshot;
    render(<RestScreen snapshot={snap} onPause={() => {}} onSkip={() => {}} onPrevious={() => {}} />);
    expect(screen.getByText('10 reps · 40 lb')).toBeTruthy();
  });
});
