import { beforeEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { StepRow } from '@/components/editor/StepRow';
import type { WorkoutStep } from '@/lib/workout/schema';

const base: WorkoutStep = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Walk',
  durationSeconds: 30,
  reps: null,
  restAfterSeconds: null,
  weightLb: null,
  notes: null,
  announce: null,
};

// The step as of the last edit (written from the change handler, never during render).
const last = { step: base };
function Harness({ initial }: { initial: WorkoutStep }) {
  const [step, setStep] = useState(initial);
  return (
    <DndContext>
      <SortableContext items={[step.id]}>
        <StepRow step={step} section="main" onChange={(next) => {
            last.step = next;
            setStep(next);
          }} onDelete={() => {}} onDuplicate={() => {}} />
      </SortableContext>
    </DndContext>
  );
}
const amount = () => screen.getByLabelText(/^(Reps|Duration in (seconds|minutes))$/) as HTMLInputElement;
const unit = () => screen.getByLabelText('Amount unit') as HTMLSelectElement;

describe('StepRow minutes', () => {
  beforeEach(() => {
    last.step = base;
  });

  it('offers reps, sec and min', () => {
    render(<Harness initial={base} />);
    expect([...unit().options].map((o) => o.value)).toEqual(['reps', 'seconds', 'minutes']);
  });

  it('typing 10 minutes stores 600 seconds; decimals work (7.5 -> 450)', () => {
    render(<Harness initial={base} />);
    fireEvent.change(unit(), { target: { value: 'minutes' } });
    fireEvent.change(amount(), { target: { value: '10' } });
    expect(last.step.durationSeconds).toBe(600);
    fireEvent.change(amount(), { target: { value: '7.5' } });
    expect(last.step.durationSeconds).toBe(450);
  });

  it('switching sec -> min re-expresses the same duration instead of changing it', () => {
    render(<Harness initial={{ ...base, durationSeconds: 100 }} />);
    expect(amount().value).toBe('100'); // 100 s is not a whole/half minute, so it opens in seconds
    fireEvent.change(unit(), { target: { value: 'minutes' } });
    expect(amount().value).toBe('1.67');
    fireEvent.change(unit(), { target: { value: 'seconds' } });
    expect(amount().value).toBe('100'); // the stored duration was never changed
  });

  it('a saved 10-minute walk reopens as "10 min"', () => {
    render(<Harness initial={{ ...base, durationSeconds: 600 }} />);
    expect(unit().value).toBe('minutes');
    expect(amount().value).toBe('10');
  });

  it('typing seconds never flips the box to minutes mid-typing', () => {
    render(<Harness initial={base} />);
    fireEvent.change(amount(), { target: { value: '60' } });
    expect(unit().value).toBe('seconds');
    expect(amount().value).toBe('60');
  });

  it('rest stays in seconds', () => {
    render(<Harness initial={base} />);
    expect(screen.getByLabelText('Rest after this step, in seconds')).toBeTruthy();
  });
});

describe('StepRow planned weight', () => {
  it('is optional and blank by default', () => {
    render(<Harness initial={base} />);
    expect((screen.getByLabelText('Planned weight in pounds') as HTMLInputElement).value).toBe('');
  });

  it('stores what you type, and clearing it (or typing 0) removes it', () => {
    render(<Harness initial={base} />);
    const weight = screen.getByLabelText('Planned weight in pounds');
    fireEvent.change(weight, { target: { value: '45' } });
    expect(last.step.weightLb).toBe(45);
    fireEvent.change(weight, { target: { value: '27.5' } });
    expect(last.step.weightLb).toBe(27.5);
    fireEvent.change(weight, { target: { value: '' } });
    expect(last.step.weightLb).toBeNull();
    fireEvent.change(weight, { target: { value: '0' } });
    expect(last.step.weightLb).toBeNull();
  });
});
