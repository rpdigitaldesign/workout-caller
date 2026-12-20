import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { DragEndEvent } from '@dnd-kit/core';

// Dragging needs real layout measurements, which the test DOM does not have, so the drag
// context is replaced by one that hands us its drop handler to call directly.
let onDragEnd: ((e: DragEndEvent) => void | Promise<void>) | undefined;
vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/core')>()),
  DndContext: ({ children, onDragEnd: handler }: { children: React.ReactNode; onDragEnd: typeof onDragEnd }) => {
    onDragEnd = handler;
    return <>{children}</>;
  },
}));
// Stable objects: the page re-fetches whenever the user or route params change identity.
const router = { push: vi.fn() };
const params = { date: '2026-12-21' };
const user = { id: 'user-1' };
vi.mock('next/navigation', () => ({ useRouter: () => router, useParams: () => params }));
vi.mock('@/hooks/useAuthUser', () => ({ useAuthUser: () => user }));
vi.mock('@/lib/database/supabaseClient', () => ({ createSupabaseBrowserClient: () => ({}) }));
vi.mock('@/lib/database/sessions', () => ({ listSessionsBetween: vi.fn(async () => []) }));
vi.mock('@/lib/database/templates', () => ({ listAllTemplates: vi.fn(async () => []) }));

const listOnDate = vi.fn();
const reorder = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@/lib/database/scheduled', () => ({
  listScheduledWorkoutsOnDate: (...a: unknown[]) => listOnDate(...a),
  reorderScheduledWorkouts: (...a: unknown[]) => reorder(...a),
  rescheduleWorkout: vi.fn(),
  skipScheduledWorkout: vi.fn(),
  deleteScheduledWorkout: vi.fn(),
  scheduleWorkoutOnDates: vi.fn(),
}));

import DayDetailsPage from '@/app/calendar/day/[date]/page';
import { blankWorkout } from '@/lib/workout/blank';
import type { ScheduledWorkout } from '@/lib/workout/schema';

const item = (id: string, title: string): ScheduledWorkout => ({
  id, userId: 'user-1', templateId: null,
  workoutSnapshot: { ...blankWorkout(), title, blocks: blankWorkout().blocks.map((b) => ({ ...b, steps: b.steps.map((s) => ({ ...s, name: 'Squats' })) })) },
  title, scheduledDate: '2026-12-21', scheduledTime: null, timezone: null, status: 'scheduled', skipReason: null,
  resultingSessionId: null, notes: null, sortOrder: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
});
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const drop = (from: string, to: string) => act(async () => { await onDragEnd!({ active: { id: from }, over: { id: to } } as unknown as DragEndEvent); });

describe('Day page: rearranging workouts', () => {
  beforeEach(() => {
    reorder.mockClear();
    reorder.mockResolvedValue(undefined);
    listOnDate.mockReset();
    listOnDate.mockResolvedValue([item('a', 'Legs'), item('b', 'Core'), item('c', 'Arms')]);
  });

  it('shows a drag handle on each workout when there are two or more', async () => {
    render(<DayDetailsPage />);
    await screen.findByText('Legs');
    expect(screen.getAllByRole('button', { name: /^Reorder:/ })).toHaveLength(3);
  });

  it('has no handle when there is only one workout', async () => {
    listOnDate.mockResolvedValue([item('a', 'Legs')]);
    render(<DayDetailsPage />);
    await screen.findByText('Legs');
    expect(screen.queryByRole('button', { name: /^Reorder:/ })).toBeNull();
  });

  it('dropping a workout in a new place reorders the list and saves the new order', async () => {
    render(<DayDetailsPage />);
    await screen.findByText('Legs');
    expect(titles()).toEqual(['Legs', 'Core', 'Arms']);
    await drop('c', 'a'); // Arms to the top
    expect(titles()).toEqual(['Arms', 'Legs', 'Core']);
    expect(reorder).toHaveBeenCalledTimes(1);
    expect(reorder.mock.calls[0]![1]).toEqual(['c', 'a', 'b']);
  });

  it('dropping in the same place does nothing', async () => {
    render(<DayDetailsPage />);
    await screen.findByText('Legs');
    await drop('a', 'a');
    expect(reorder).not.toHaveBeenCalled();
  });

  it('if saving fails it says so and reloads the saved order', async () => {
    render(<DayDetailsPage />);
    await screen.findByText('Legs');
    reorder.mockRejectedValue(new Error('no column'));
    await drop('c', 'a');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not save the new order/);
    await waitFor(() => expect(listOnDate).toHaveBeenCalledTimes(2)); // refreshed from the database
    expect(titles()).toEqual(['Legs', 'Core', 'Arms']);
  });
});
