import { describe, expect, it, vi } from 'vitest';
import { createSession, getSession } from '@/lib/database/sessions';
import { blankWorkout } from '@/lib/workout/blank';

const row = (performed: unknown) => ({
  id: 's1',
  user_id: 'u1',
  template_id: null,
  scheduled_workout_id: null,
  workout_snapshot: { ...blankWorkout(), title: 'T', blocks: [{ ...blankWorkout().blocks[0]!, steps: [{ ...blankWorkout().blocks[0]!.steps[0]!, name: 'A' }] }] },
  title: 'T',
  started_at: '2026-12-20T00:00:00Z',
  status: 'completed',
  performed,
});

const leg = { stepId: 'a', name: 'Run', origin: 'main', round: 1, speedMph: 6, inclinePct: null, seconds: 60 };

function client(performed: unknown) {
  const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: row(performed), error: null }) }) }));
  const select = () => ({ eq: () => ({ maybeSingle: async () => ({ data: row(performed), error: null }) }) });
  return { insert, client: { from: () => ({ insert, select }) } as never };
}

const input = { userId: 'u1', workoutSnapshot: blankWorkout(), title: 'T', startedAt: '2026-12-20T00:00:00Z', status: 'completed' as const };

describe('what was done, in storage', () => {
  it('is sent only when there is something to store, so other sessions save as before', async () => {
    const a = client(null);
    await createSession(a.client, { ...input, performed: [] });
    expect((a.insert.mock.calls[0] as unknown as [object])[0]).not.toHaveProperty('performed');
    const b = client([leg]);
    await createSession(b.client, { ...input, performed: [leg as never] });
    expect((b.insert.mock.calls[0] as unknown as [object])[0]).toHaveProperty('performed', [leg]);
  });

  it('drops a damaged entry rather than breaking the history page', async () => {
    const session = await getSession(client([leg, { name: 'broken' }]).client, 's1');
    expect(session!.performed).toEqual([leg]);
  });
});
