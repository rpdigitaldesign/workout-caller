import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/hooks/useAuthUser', () => ({ useAuthUser: () => ({ id: 'user-1' }) }));
vi.mock('@/lib/database/supabaseClient', () => ({ createSupabaseBrowserClient: () => ({}) }));
vi.mock('@/lib/workout/draftStore', () => ({ saveDraft: vi.fn() }));

import { TemplateCard } from '@/components/workouts/TemplateCard';
import { blankWorkout } from '@/lib/workout/blank';
import type { WorkoutTemplate } from '@/lib/workout/schema';

function template(): WorkoutTemplate {
  return {
    id: 't1',
    userId: 'user-1',
    workout: { ...blankWorkout(), title: 'Leg day', tags: ['legs'] },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as WorkoutTemplate;
}

describe('Workouts list card', () => {
  beforeEach(() => push.mockClear());

  it('shows Schedule and Edit as the two main buttons, with Start Now in the menu', () => {
    render(<TemplateCard template={template()} usage={undefined} onChanged={() => {}} />);
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    // Start Now is not a main button any more…
    expect(screen.queryByRole('button', { name: 'Start Now' })).toBeNull();
    // …it lives in the ⋯ menu together with the other secondary actions.
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent);
    expect(items).toEqual(['Start Now', 'Duplicate', 'Create Modified Version', 'Delete']);
  });

  it('Edit opens the workout editor, and Start Now from the menu starts a run', () => {
    render(<TemplateCard template={template()} usage={undefined} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(push).toHaveBeenLastCalledWith('/workouts/t1');
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Start Now' }));
    expect(push).toHaveBeenLastCalledWith(expect.stringMatching(/^\/workout\/.+\/run$/));
  });
});
