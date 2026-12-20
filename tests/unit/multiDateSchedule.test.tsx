import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { mergeDates, toggleDate, weeklyDates } from '@/lib/calendar/multiDate';
import { MAX_SCHEDULE_DATES, scheduleWorkoutOnDates } from '@/lib/database/scheduled';
import { ScheduleSheet } from '@/components/calendar/ScheduleSheet';
import { blankWorkout } from '@/lib/workout/blank';

describe('date helpers', () => {
  it('toggleDate adds and removes, keeping the list sorted', () => {
    expect(toggleDate(['2026-12-20'], '2026-12-18')).toEqual(['2026-12-18', '2026-12-20']);
    expect(toggleDate(['2026-12-18', '2026-12-20'], '2026-12-18')).toEqual(['2026-12-20']);
  });

  it('weeklyDates picks the chosen weekdays from the start date, for N weeks', () => {
    // 2026-12-16 is a Wednesday. Mon (1) + Wed (3) for 2 weeks.
    expect(weeklyDates('2026-12-16', [1, 3], 2)).toEqual(['2026-12-16', '2026-12-21', '2026-12-23', '2026-12-28']);
    expect(weeklyDates('2026-12-16', [], 4)).toEqual([]);
    expect(weeklyDates('2026-12-16', [3], 0)).toEqual([]);
  });

  it('weeklyDates crosses month and year ends correctly', () => {
    expect(weeklyDates('2026-12-30', [4, 5], 1)).toEqual(['2026-12-31', '2027-01-01']);
  });

  it('mergeDates removes duplicates', () => {
    expect(mergeDates(['2026-12-16', '2026-12-18'], ['2026-12-18', '2026-12-21'])).toEqual(['2026-12-16', '2026-12-18', '2026-12-21']);
  });
});

function fakeInsertClient(result: { error?: unknown } = {}) {
  const inserted: unknown[][] = [];
  const builder = {
    insert: vi.fn((rows: unknown[]) => {
      inserted.push(rows);
      return builder;
    }),
    select: vi.fn(() => ({
      then: (resolve: (v: unknown) => unknown) =>
        resolve({
          data: result.error ? null : inserted[0]!.map((r, i) => ({ ...(r as object), id: `id-${i}`, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', timezone: null, skip_reason: null, resulting_session_id: null })),
          error: result.error ?? null,
        }),
    })),
  };
  const client = { from: vi.fn(() => builder) } as unknown as SupabaseClient;
  return { client, builder, inserted };
}

function input(dates: string[]) {
  const w = blankWorkout();
  return {
    userId: 'u1',
    workoutSnapshot: { ...w, title: 'Legs', blocks: w.blocks.map((b) => ({ ...b, steps: b.steps.map((s) => ({ ...s, name: 'Squats' })) })) },
    title: 'Legs',
    scheduledTime: '07:30',
    notes: 'gym',
    dates,
  };
}

describe('scheduleWorkoutOnDates', () => {
  it('creates one independent copy per day with a single insert', async () => {
    const { client, builder, inserted } = fakeInsertClient();
    const out = await scheduleWorkoutOnDates(client, input(['2026-12-23', '2026-12-21', '2026-12-21']));
    expect(builder.insert).toHaveBeenCalledTimes(1); // one statement: all days or none
    expect(inserted[0]!.map((r) => (r as { scheduled_date: string }).scheduled_date)).toEqual(['2026-12-21', '2026-12-23']); // sorted, de-duplicated
    expect(inserted[0]!.every((r) => (r as { scheduled_time: string }).scheduled_time === '07:30')).toBe(true);
    expect(inserted[0]!.every((r) => (r as { status: string }).status === 'scheduled')).toBe(true);
    expect(out).toHaveLength(2);
  });

  it('rejects an empty list, a bad date, and too many days without touching the database', async () => {
    const { client, builder } = fakeInsertClient();
    await expect(scheduleWorkoutOnDates(client, input([]))).rejects.toThrow(/at least one/);
    await expect(scheduleWorkoutOnDates(client, input(['12/21/2026']))).rejects.toThrow(/not valid/);
    const many = Array.from({ length: MAX_SCHEDULE_DATES + 1 }, (_, i) => `2027-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`);
    await expect(scheduleWorkoutOnDates(client, input(many))).rejects.toThrow(/at most/);
    expect(builder.insert).not.toHaveBeenCalled();
  });

  it('surfaces a database error', async () => {
    const { client } = fakeInsertClient({ error: new Error('boom') });
    await expect(scheduleWorkoutOnDates(client, input(['2026-12-21']))).rejects.toThrow('boom');
  });
});

describe('ScheduleSheet', () => {
  const setup = (over: Partial<Parameters<typeof ScheduleSheet>[0]> = {}) => {
    const onConfirm = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(<ScheduleSheet open workoutTitle="Legs" defaultDate="2026-12-16" onClose={onClose} onConfirm={onConfirm} {...over} />);
    return { onConfirm, onClose };
  };
  const day = (label: RegExp) => screen.getByRole('button', { name: label });

  it('starts with the default day selected, so one tap still schedules one day', async () => {
    const { onConfirm } = setup();
    expect(day(/December 16, 2026/).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ dates: ['2026-12-16'], time: null, notes: null }));
  });

  it('lets you pick several days, and labels the button with how many', async () => {
    const { onConfirm } = setup();
    fireEvent.click(day(/December 18, 2026/));
    fireEvent.click(day(/December 21, 2026/));
    fireEvent.click(screen.getByRole('button', { name: 'Schedule 3 days' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ dates: ['2026-12-16', '2026-12-18', '2026-12-21'], time: null, notes: null }));
  });

  it('unselecting every day disables Schedule', () => {
    setup();
    fireEvent.click(day(/December 16, 2026/));
    expect((screen.getByRole('button', { name: 'Schedule' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('weekly repeat adds the chosen weekdays for N weeks to whatever is picked', async () => {
    const { onConfirm } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Repeat weekly…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Wed' }));
    fireEvent.change(screen.getByLabelText('Number of weeks'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add 4 days' }));
    fireEvent.click(screen.getByRole('button', { name: /^Schedule \d+ days$/ }));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith({
        dates: ['2026-12-16', '2026-12-21', '2026-12-23', '2026-12-28'], // the 16th was already picked, not doubled
        time: null,
        notes: null,
      }),
    );
  });

  it('applies one time and note to every day', async () => {
    const { onConfirm } = setup();
    fireEvent.click(day(/December 18, 2026/));
    fireEvent.change(document.querySelector('input[type="time"]')!, { target: { value: '07:30' } });
    fireEvent.change(screen.getByPlaceholderText(/Gym before work/), { target: { value: ' gym ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule 2 days' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ dates: ['2026-12-16', '2026-12-18'], time: '07:30', notes: 'gym' }));
  });

  it('shows an error and stays open if saving fails', async () => {
    const onConfirm = vi.fn(async () => {
      throw new Error('nope');
    });
    const { onClose } = setup({ onConfirm });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nothing was added/);
    expect(onClose).not.toHaveBeenCalled();
  });
});
