import { describe, expect, it } from 'vitest';
import { v4 as uuid } from 'uuid';
import { WorkoutSchema, WorkoutStepSchema, LIMITS } from '@/lib/workout/schema';
import { WorkoutCommandSchema } from '@/types/command';

function validStep(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: uuid(),
    name: 'Squats',
    durationSeconds: 40,
    ...overrides,
  };
}

/** A one-block workout; `rounds`, `roundRestSeconds` and `steps` apply to that block. */
function validWorkout({
  rounds = 3,
  roundRestSeconds = 30,
  steps = [validStep()],
  ...overrides
}: Partial<Record<string, unknown>> = {}) {
  return {
    title: 'Leg Day',
    blocks: [{ id: uuid(), rounds, roundRestSeconds, steps }],
    ...overrides,
  };
}

describe('WorkoutStepSchema', () => {
  it('accepts a well-formed step', () => {
    expect(WorkoutStepSchema.safeParse(validStep()).success).toBe(true);
  });

  it('rejects a negative duration', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ durationSeconds: -5 })).success).toBe(false);
  });

  it('rejects a zero duration', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ durationSeconds: 0 })).success).toBe(false);
  });

  it('accepts a null duration (manual-advance step)', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ durationSeconds: null })).success).toBe(true);
  });

  it('rejects a name over the max length', () => {
    const tooLong = 'x'.repeat(LIMITS.STEP_NAME_MAX + 1);
    expect(WorkoutStepSchema.safeParse(validStep({ name: tooLong })).success).toBe(false);
  });

  it('accepts a reps-only step (null duration)', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ durationSeconds: null, reps: 15 })).success).toBe(true);
  });

  it('accepts a step with neither reps nor duration set (genuinely unspecified)', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ durationSeconds: null, reps: null })).success).toBe(true);
  });

  it('rejects a step with both duration and reps set', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ durationSeconds: 40, reps: 15 })).success).toBe(false);
  });

  it('defaults restAfterSeconds to null when omitted', () => {
    const parsed = WorkoutStepSchema.parse(validStep());
    expect(parsed.restAfterSeconds).toBeNull();
  });

  it('accepts an explicit restAfterSeconds, including explicit zero', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ restAfterSeconds: 30 })).success).toBe(true);
    expect(WorkoutStepSchema.parse(validStep({ restAfterSeconds: 0 })).restAfterSeconds).toBe(0);
  });

  it('rejects a negative restAfterSeconds', () => {
    expect(WorkoutStepSchema.safeParse(validStep({ restAfterSeconds: -5 })).success).toBe(false);
  });
});

describe('WorkoutSchema', () => {
  it('accepts a well-formed workout', () => {
    expect(WorkoutSchema.safeParse(validWorkout()).success).toBe(true);
  });

  it('rejects zero rounds', () => {
    expect(WorkoutSchema.safeParse(validWorkout({ rounds: 0 })).success).toBe(false);
  });

  it('rejects an unreasonable number of rounds', () => {
    expect(WorkoutSchema.safeParse(validWorkout({ rounds: LIMITS.MAX_ROUNDS + 1 })).success).toBe(false);
  });

  it('rejects a workout with no steps', () => {
    expect(WorkoutSchema.safeParse(validWorkout({ steps: [] })).success).toBe(false);
  });

  it('rejects more steps than the configured maximum', () => {
    const steps = Array.from({ length: LIMITS.MAX_STEPS + 1 }, () => validStep());
    expect(WorkoutSchema.safeParse(validWorkout({ steps })).success).toBe(false);
  });

  it('rejects a malformed workout missing required fields', () => {
    expect(WorkoutSchema.safeParse({ title: 'Missing steps' }).success).toBe(false);
  });

  it('defaults warmup, cooldown, and tags to empty arrays', () => {
    const parsed = WorkoutSchema.parse(validWorkout());
    expect(parsed.warmup).toEqual([]);
    expect(parsed.cooldown).toEqual([]);
    expect(parsed.tags).toEqual([]);
  });

  it('no longer has postWarmupRestSeconds/preCooldownRestSeconds keys — those fields were removed in favor of per-step restAfterSeconds', () => {
    const parsed = WorkoutSchema.parse(validWorkout());
    expect(parsed).not.toHaveProperty('postWarmupRestSeconds');
    expect(parsed).not.toHaveProperty('preCooldownRestSeconds');
  });

  it('needs at least one block, and no more than the maximum', () => {
    expect(WorkoutSchema.safeParse(validWorkout({ blocks: [] })).success).toBe(false);
    const block = () => ({ id: uuid(), steps: [validStep()] });
    const many = (n: number) => Array.from({ length: n }, block);
    expect(WorkoutSchema.safeParse(validWorkout({ blocks: many(LIMITS.MAX_BLOCKS) })).success).toBe(true);
    expect(WorkoutSchema.safeParse(validWorkout({ blocks: many(LIMITS.MAX_BLOCKS + 1) })).success).toBe(false);
  });

  it('rejects a negative roundRestSeconds', () => {
    expect(WorkoutSchema.safeParse(validWorkout({ roundRestSeconds: -5 })).success).toBe(false);
  });
});

describe('WorkoutCommandSchema', () => {
  const base = { ref: { descriptor: "last Tuesday's workout" } };

  it('parses each of the five command variants', () => {
    expect(WorkoutCommandSchema.safeParse({ type: 'find_workout', ...base }).success).toBe(true);
    expect(
      WorkoutCommandSchema.safeParse({ type: 'modify_workout', ...base, instruction: 'swap push-ups for chest press' })
        .success,
    ).toBe(true);
    expect(
      WorkoutCommandSchema.safeParse({
        type: 'schedule_workout',
        ...base,
        naturalLanguageDate: 'Saturday',
        naturalLanguageTime: '9am',
        notes: null,
      }).success,
    ).toBe(true);
    expect(
      WorkoutCommandSchema.safeParse({
        type: 'modify_and_schedule',
        ...base,
        instruction: 'make rests 30 seconds',
        naturalLanguageDate: 'Saturday',
        naturalLanguageTime: null,
      }).success,
    ).toBe(true);
    expect(
      WorkoutCommandSchema.safeParse({
        type: 'reschedule',
        ...base,
        naturalLanguageDate: 'Friday',
        naturalLanguageTime: null,
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown command type', () => {
    expect(WorkoutCommandSchema.safeParse({ type: 'delete_everything', ...base }).success).toBe(false);
  });

  it('rejects an overlong instruction', () => {
    const instruction = 'x'.repeat(LIMITS.MAX_INSTRUCTION_CHARS + 1);
    expect(
      WorkoutCommandSchema.safeParse({ type: 'modify_workout', ...base, instruction }).success,
    ).toBe(false);
  });
});

describe('planned weight on a step', () => {
  it('is optional: steps without it parse with null (older saved workouts stay valid)', () => {
    const parsed = WorkoutSchema.parse(validWorkout());
    expect(parsed.blocks[0]!.steps.every((s) => s.weightLb === null)).toBe(true);
  });

  it('accepts a positive weight and rejects zero, negative and absurd values', () => {
    const withWeight = (weightLb: number) => {
      const w = validWorkout() as { blocks: Array<{ steps: Array<Record<string, unknown>> }> };
      w.blocks[0]!.steps[0]!.weightLb = weightLb;
      return WorkoutSchema.safeParse(w).success;
    };
    expect(withWeight(45)).toBe(true);
    expect(withWeight(27.5)).toBe(true);
    expect(withWeight(0)).toBe(false);
    expect(withWeight(-5)).toBe(false);
    expect(withWeight(5000)).toBe(false);
  });
});
