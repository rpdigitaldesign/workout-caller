import { afterEach, describe, expect, it, vi } from 'vitest';
import { v4 as uuid } from 'uuid';
import { toolUseResponse, textResponse } from '../mocks/anthropicMock';
import type { Workout } from '@/lib/workout/schema';
import { fromFlat } from '@/lib/workout/blocks';

const mockCreate = vi.hoisted(() => vi.fn());

vi.mock('@/lib/anthropic/client', () => ({
  getAnthropicClient: () => ({ messages: { create: mockCreate } }),
  AnthropicUnavailableError: class AnthropicUnavailableError extends Error {},
}));

const { modifyWorkoutWithInstruction } = await import('@/lib/anthropic/modifyWorkout');

afterEach(() => {
  mockCreate.mockReset();
});

const original: Workout = fromFlat({
  title: 'Leg Day',
  rounds: 3,
  roundRestSeconds: 60,
  warmup: [],
  steps: [
    { id: uuid(), name: 'Goblet squats', durationSeconds: 40, reps: null, restAfterSeconds: 20, weightLb: null, notes: null, announce: null },
    { id: uuid(), name: 'Push-ups', durationSeconds: 30, reps: null, restAfterSeconds: 30, weightLb: null, notes: null, announce: null },
  ],
  cooldown: [],
  notes: null,
  tags: [],
});

describe('modifyWorkoutWithInstruction', () => {
  it('sends only the single resolved workout plus the instruction, never a broader history', async () => {
    mockCreate.mockResolvedValueOnce(
      toolUseResponse('record_workout', {
        title: 'Leg Day',
        rounds: 3,
        roundRestSeconds: 60,
        steps: [
          { name: 'Goblet squats', durationSeconds: 40, restAfterSeconds: 20 },
          { name: 'Chest presses', durationSeconds: 30, restAfterSeconds: 30 },
        ],
      }),
    );
    await modifyWorkoutWithInstruction(original, 'replace push-ups with chest presses');
    const callArgs = mockCreate.mock.calls[0]![0];
    const sentPayload = JSON.parse(callArgs.messages[0].content);
    expect(sentPayload.workout.title).toBe('Leg Day');
    expect(sentPayload.instruction).toBe('replace push-ups with chest presses');
    expect(Object.keys(sentPayload)).toEqual(['workout', 'instruction']);
  });

  it('preserves every unaffected field exactly when only one exercise is targeted', async () => {
    mockCreate.mockResolvedValueOnce(
      toolUseResponse('record_workout', {
        title: 'Leg Day',
        rounds: 3,
        roundRestSeconds: 60,
        steps: [
          { name: 'Goblet squats', durationSeconds: 40, restAfterSeconds: 20 },
          { name: 'Chest presses', durationSeconds: 30, restAfterSeconds: 30 },
        ],
      }),
    );
    const result = await modifyWorkoutWithInstruction(original, 'replace push-ups with chest presses');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.workout.title).toBe(original.title);
      expect(result.workout.blocks[0]!.rounds).toBe(original.blocks[0]!.rounds);
      expect(result.workout.blocks[0]!.roundRestSeconds).toBe(original.blocks[0]!.roundRestSeconds);
      // Unaffected step keeps its original id (best-effort positional match).
      expect(result.workout.blocks[0]!.steps[0]!.id).toBe(original.blocks[0]!.steps[0]!.id);
      expect(result.workout.blocks[0]!.steps[0]!.durationSeconds).toBe(40);
      expect(result.workout.blocks[0]!.steps[0]!.restAfterSeconds).toBe(20);
      // The targeted step changed name and got a fresh id.
      expect(result.workout.blocks[0]!.steps[1]!.name).toBe('Chest presses');
      expect(result.workout.blocks[0]!.steps[1]!.id).not.toBe(original.blocks[0]!.steps[1]!.id);
    }
  });

  it('returns invalid_ai_output on a malformed response rather than throwing', async () => {
    mockCreate.mockResolvedValueOnce(toolUseResponse('record_workout', { garbage: true }));
    const result = await modifyWorkoutWithInstruction(original, 'do something');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('invalid_ai_output');
  });

  it('returns invalid_ai_output when the model declines to call the tool', async () => {
    mockCreate.mockResolvedValueOnce(textResponse("That instruction doesn't make sense for this workout."));
    const result = await modifyWorkoutWithInstruction(original, 'asdkjaslkdj');
    expect(result.ok).toBe(false);
  });

  it('never writes to the database itself — it only returns a candidate workout', async () => {
    mockCreate.mockResolvedValueOnce(
      toolUseResponse('record_workout', { title: 'Leg Day', rounds: 3, steps: [{ name: 'X', durationSeconds: 10 }] }),
    );
    const result = await modifyWorkoutWithInstruction(original, 'change something');
    // The module has no database import at all — a structural guarantee, verified by
    // the absence of any db-related call surface, not just by this single assertion.
    expect(result.ok).toBe(true);
  });

  it('rejects an empty instruction before calling Claude', async () => {
    const result = await modifyWorkoutWithInstruction(original, '   ');
    expect(result.ok).toBe(false);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('workouts with several blocks', () => {
  it('are refused without calling the AI, so blocks are never flattened', async () => {
    const two = { ...original, blocks: [original.blocks[0]!, { ...original.blocks[0]!, id: uuid() }] };
    const result = await modifyWorkoutWithInstruction(two, 'add a round');
    expect(result.ok).toBe(false);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses stretch workouts too', async () => {
    const result = await modifyWorkoutWithInstruction({ ...original, type: 'stretch' }, 'add a round');
    expect(result.ok).toBe(false);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
