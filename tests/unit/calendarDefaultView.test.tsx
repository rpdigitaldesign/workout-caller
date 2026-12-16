import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useAuthUser', () => ({ useAuthUser: () => null }));
vi.mock('@/lib/database/supabaseClient', () => ({ createSupabaseBrowserClient: () => ({}) }));

import CalendarPage from '@/app/calendar/page';

describe('Calendar page', () => {
  it('opens in the week view, listed before month and agenda', () => {
    render(<CalendarPage />);
    const tabs = ['week', 'month', 'agenda'].map((name) => screen.getByRole('button', { name }));
    // The selected view button is the highlighted (accent) one.
    expect(tabs[0]!.className).toContain('bg-accent');
    expect(tabs[1]!.className).not.toContain('bg-accent');
    // Week view lists seven days; the month grid would not.
    expect(screen.getAllByText(/Nothing/).length).toBe(7);
  });
});
