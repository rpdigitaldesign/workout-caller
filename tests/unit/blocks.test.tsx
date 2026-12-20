import { describe, expect, it } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { v4 as uuid } from 'uuid';
import { WorkoutEditor } from '@/components/editor/WorkoutEditor';
import { WorkoutEngine, buildSegments } from '@/lib/workout/engine';
import { describeStructure, duplicateBlock, fromFlat, toFlat } from '@/lib/workout/blocks';
import { buildPositionAnnouncement } from '@/lib/speech/speech';
import { WorkoutSchema, type Workout, type WorkoutBlock, type WorkoutStep } from '@/lib/workout/schema';

const step = (name: string, rest: number | null = null): WorkoutStep => ({
  id: uuid(), name, durationSeconds: 30, reps: null, restAfterSeconds: rest, weightLb: null, notes: null, announce: null,
});
const block = (steps: WorkoutStep[], over: Partial<WorkoutBlock> = {}): WorkoutBlock => ({
  id: uuid(), name: null, rounds: 1, roundRestSeconds: null, restAfterSeconds: null, steps, ...over,
});
const workout = (blocks: WorkoutBlock[], over: Partial<Workout> = {}): Workout => ({
  title: 'W', warmup: [], blocks, cooldown: [], notes: null, tags: [], ...over,
});
/** "Squat r1", "rest 20" … a readable picture of the run. */
const run = (w: Workout) =>
  buildSegments(w).map((s) => (s.kind === 'exercise' ? `${s.name}${s.roundNumber ? ` r${s.roundNumber}` : ''}` : `${s.kind} ${s.durationSeconds}`));

const twoBlocks = () =>
  workout(
    [
      block([step('Squat', 10), step('Press', 999)], { rounds: 2, roundRestSeconds: 40, restAfterSeconds: 90 }),
      block([step('Curl', 999)], { rounds: 3, roundRestSeconds: 15, restAfterSeconds: 60, name: 'Arms' }),
    ],
    { warmup: [step('Walk', 5)], cooldown: [step('Stretch', 7)] },
  );

describe('playing blocks', () => {
  it('finishes every round of a block before the next one, with each block’s own rests', () => {
    expect(run(twoBlocks())).toEqual([
      'Walk', 'rest 5',
      'Squat r1', 'rest 10', 'Press r1', 'roundRest 40',
      'Squat r2', 'rest 10', 'Press r2', 'rest 90',
      'Curl r1', 'roundRest 15', 'Curl r2', 'roundRest 15', 'Curl r3', 'rest 60',
      'Stretch',
    ]);
  });

  it('adds no rest after the very last exercise when there is no cool-down', () => {
    const w = { ...twoBlocks(), cooldown: [] };
    expect(run(w).slice(-2)).toEqual(['roundRest 15', 'Curl r3']);
  });

  it('reports the block and its round count while running', () => {
    const engine = new WorkoutEngine(workout([block([step('A')], { rounds: 2 }), block([step('B')], { rounds: 4 })]), { getReadySeconds: 0 });
    const T0 = 1_700_000_000_000;
    expect(engine.start(T0)).toMatchObject({ blockNumber: 1, totalBlocks: 2, roundNumber: 1, totalRounds: 2 });
    expect(engine.tick(T0 + 61_000)).toMatchObject({ blockNumber: 2, roundNumber: 1, totalRounds: 4 });
  });
});

describe('announcing blocks and rounds', () => {
  const at = (blockNumber: number, roundNumber: number, totalRounds: number, totalBlocks: number, blockName: string | null = null) => ({
    state: 'exercise' as const, blockNumber, roundNumber, totalRounds, totalBlocks,
    currentSegment: { blockName } as never,
  });
  it('a single block sounds as before', () => {
    expect(buildPositionAnnouncement(at(1, 1, 1, 1), null)).toBe('Round 1.');
    expect(buildPositionAnnouncement(at(1, 2, 3, 1), { blockNumber: 1, roundNumber: 1 })).toBe('Round 2.');
    expect(buildPositionAnnouncement(at(1, 2, 3, 1), { blockNumber: 1, roundNumber: 2 })).toBe('');
  });
  it('names a new block even when the round number is unchanged', () => {
    expect(buildPositionAnnouncement(at(2, 1, 3, 2, 'Arms'), { blockNumber: 1, roundNumber: 1 })).toBe('Block 2, Arms. Round 1.');
    expect(buildPositionAnnouncement(at(2, 1, 1, 2), { blockNumber: 1, roundNumber: 2 })).toBe('Block 2.');
  });
});

describe('block helpers', () => {
  it('converts a one-block workout to the old flat shape and back without changing playback', () => {
    const w = workout([block([step('A', 10), step('B', 20)], { rounds: 3, roundRestSeconds: 30, restAfterSeconds: 45 })], {
      cooldown: [step('C')],
    });
    const flat = toFlat(w)!;
    expect(flat.rounds).toBe(3);
    expect(flat.steps[1]!.restAfterSeconds).toBe(45);
    expect(run(fromFlat(flat))).toEqual(run(w));
    expect(toFlat(twoBlocks())).toBeNull();
  });

  it('gives a duplicated block new ids, and describes the structure', () => {
    const b = block([step('A')]);
    const copy = duplicateBlock(b);
    expect(copy.id).not.toBe(b.id);
    expect(copy.steps[0]!.id).not.toBe(b.steps[0]!.id);
    expect(describeStructure(workout([block([step('A')], { rounds: 3 })]))).toBe('3 rounds');
    expect(describeStructure(twoBlocks())).toBe('2 blocks');
  });
});

describe('editing blocks', () => {
  let latest: Workout;
  function Harness({ initial }: { initial: Workout }) {
    const [value, setValue] = useState(initial);
    latest = value;
    return <WorkoutEditor value={value} onChange={setValue} />;
  }
  const names = () => latest.blocks.map((b) => b.steps.map((s) => s.name));

  it('adds a block with its own rounds', () => {
    render(<Harness initial={workout([block([step('Squat')])])} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add block' }));
    expect(latest.blocks).toHaveLength(2);
    const second = screen.getByRole('region', { name: 'Block 2' });
    fireEvent.change(within(second).getByLabelText('Rounds'), { target: { value: '4' } });
    expect(latest.blocks.map((b) => b.rounds)).toEqual([1, 4]);
  });

  it('moves an exercise to another block and to a new one', () => {
    render(<Harness initial={workout([block([step('Squat'), step('Press'), step('Curl')]), block([step('Row')])])} />);
    fireEvent.change(screen.getByLabelText('Move Press to another block'), { target: { value: latest.blocks[1]!.id } });
    expect(names()).toEqual([['Squat', 'Curl'], ['Row', 'Press']]);
    fireEvent.change(screen.getByLabelText('Move Curl to another block'), { target: { value: 'new' } });
    expect(names()).toEqual([['Squat'], ['Row', 'Press'], ['Curl']]);
  });

  it('asks before deleting a block, and cannot delete the only one', () => {
    render(<Harness initial={workout([block([step('Squat')]), block([step('Row')])])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Block 2 actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete block' }));
    expect(latest.blocks).toHaveLength(2);
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete block' }));
    expect(names()).toEqual([['Squat']]);
    fireEvent.click(screen.getByRole('button', { name: 'Block 1 actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Delete block' })).toBeNull();
  });

  it('a block emptied of exercises cannot be saved', () => {
    render(<Harness initial={workout([block([step('Squat')]), block([step('Row')])])} />);
    fireEvent.change(screen.getByLabelText('Move Row to another block'), { target: { value: latest.blocks[0]!.id } });
    expect(screen.getByText('Add an exercise, or delete this block, before saving.')).toBeTruthy();
    expect(WorkoutSchema.safeParse(latest).success).toBe(false);
  });
});
