'use client';

import { useState } from 'react';
import { v4 as uuid } from 'uuid';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { StepRow, type StepSection } from './StepRow';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MoreMenu } from '@/components/ui/MoreMenu';
import { duplicateBlock, newBlock } from '@/lib/workout/blocks';
import { TYPE_STYLE, workoutType } from '@/lib/workout/types';
import { LIMITS, type Workout, type WorkoutBlock, type WorkoutStep, type WorkoutType } from '@/lib/workout/schema';
import { estimateWorkoutDuration, formatDuration } from '@/lib/workout/duration';

export interface WorkoutEditorProps {
  value: Workout;
  onChange: (next: Workout) => void;
}

/** Default rest-after values are contextual to the section and apply ONLY
 * at step-creation time — the stored value afterward is a plain nullable
 * number, with 0 preserved exactly as an explicit "no rest" choice. */
const NEW_BLOCK = 'new';
const STRETCH_REST_SECONDS = 10;
/** The types that can be chosen here. Cardio gets its own setup. */
const EDITABLE_TYPES: WorkoutType[] = ['strength', 'stretch'];

const DEFAULT_REST_SECONDS: Record<StepSection, number> = {
  warmup: 10,
  main: 30,
  cooldown: 10,
};

function newStep(section: StepSection, stretch = false): WorkoutStep {
  return {
    id: uuid(),
    name: '',
    durationSeconds: 30,
    reps: null,
    restAfterSeconds: stretch ? STRETCH_REST_SECONDS : DEFAULT_REST_SECONDS[section],
    weightLb: null,
    notes: null,
    announce: null,
  };
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const copy = [...arr];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item!);
  return copy;
}

/**
 * A nullable rest-duration input, used for all three rest settings
 * (round, post-warmup, pre-cooldown). `hint` spells out whether the value
 * repeats or applies once, since that distinction is easy to miss
 * otherwise — e.g. "Rest between rounds" and "Rest after warmup" look
 * similar but behave very differently in the timer.
 */
function RestSecondsField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: number | null;
  onChange: (next: number | null) => void;
}) {
  return (
    <div className="flex-1">
      <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">{label}</label>
      <input
        type="number"
        min={0}
        value={value ?? ''}
        placeholder="None"
        onChange={(e) => onChange(e.target.value === '' ? null : Math.max(0, Number(e.target.value)))}
        className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
      />
      <p className="mt-1 text-xs text-text-muted">{hint}</p>
    </div>
  );
}

function StepList({
  listId,
  section,
  label,
  steps,
  onUpdate,
  emptyHint,
  inBlock = false,
  moveTargets,
  onMoveStep,
  stretch = false,
}: {
  /** Stable, unique per call site — passed to DndContext so its internal
   * accessibility-description id is deterministic across server and client
   * renders. Without this, dnd-kit falls back to a module-level counter
   * that increments once per DndContext instance mounted on the page;
   * with three independent StepLists that counter's value doesn't line up
   * between the server-rendered HTML and the client's hydration pass,
   * producing a real (if harmless) hydration-mismatch warning. */
  listId: string;
  section: StepSection;
  label: string;
  steps: WorkoutStep[];
  onUpdate: (next: WorkoutStep[]) => void;
  emptyHint: string;
  /** A block's exercise list: the last exercise's own rest is not used. */
  inBlock?: boolean;
  moveTargets?: Array<{ id: string; label: string }>;
  onMoveStep?: (step: WorkoutStep, targetId: string) => void;
  stretch?: boolean;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const nameFor = (id: string | number) => steps.find((s) => s.id === id)?.name.trim() || 'step';

  const announcements: Announcements = {
    onDragStart({ active }) {
      return `Picked up ${nameFor(active.id)}.`;
    },
    onDragOver({ active, over }) {
      return over ? `${nameFor(active.id)} was moved.` : `${nameFor(active.id)} is no longer over a droppable area.`;
    },
    onDragEnd({ active, over }) {
      return over ? `${nameFor(active.id)} was dropped.` : `${nameFor(active.id)} was dropped without reordering.`;
    },
    onDragCancel({ active }) {
      return `Reordering ${nameFor(active.id)} was cancelled.`;
    },
  };

  // dnd-kit hands back ids, not indices, and `steps` may have changed shape
  // since the drag started (e.g. a different row was deleted mid-drag via
  // a second touch point, or a mouse click during a keyboard-driven drag).
  // Resolve indices against the CURRENT array and bail out — rather than
  // splicing against a stale/-1 index — if either the dragged row or the
  // drop target no longer exists.
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = steps.findIndex((s) => s.id === active.id);
    const newIndex = steps.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    onUpdate(move(steps, oldIndex, newIndex));
  };

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-text-muted">{label}</h3>
        <Button
          type="button"
          size="md"
          variant="secondary"
          disabled={steps.length >= LIMITS.MAX_STEPS}
          onClick={() => onUpdate([...steps, newStep(section, stretch)])}
        >
          + Add
        </Button>
      </div>
      {steps.length === 0 && <p className="text-sm text-text-muted">{emptyHint}</p>}
      <DndContext
        id={listId}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{ announcements }}
      >
        <SortableContext items={steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <div className="flex flex-col gap-2">
            {steps.map((step, index) => (
              <StepRow
                key={step.id}
                step={step}
                restUnused={inBlock && index === steps.length - 1}
                stretch={stretch}
                moveTargets={moveTargets}
                onMove={onMoveStep ? (targetId) => onMoveStep(step, targetId) : undefined}
                section={section}
                onChange={(next) => onUpdate(steps.map((s, i) => (i === index ? next : s)))}
                onDelete={() => onUpdate(steps.filter((_, i) => i !== index))}
                onDuplicate={() =>
                  onUpdate([...steps.slice(0, index + 1), { ...step, id: uuid() }, ...steps.slice(index + 1)])
                }
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </section>
  );
}

/**
 * The blocks of a workout, in order. Each has its own rounds and rests; all of a block's
 * rounds are done before the next block starts.
 */
function BlockList({ value, onChange }: WorkoutEditorProps) {
  const { blocks } = value;
  const [deleting, setDeleting] = useState<string | null>(null);
  const setBlocks = (next: WorkoutBlock[]) => onChange({ ...value, blocks: next });
  const update = (id: string, patch: Partial<WorkoutBlock>) => setBlocks(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const labelOf = (block: WorkoutBlock, i: number) => block.name?.trim() || `Block ${i + 1}`;
  const full = blocks.length >= LIMITS.MAX_BLOCKS;
  const stretch = workoutType(value) === 'stretch';

  /** Moves an exercise to the end of another block, or into a new block of its own. */
  const moveStep = (fromId: string, step: WorkoutStep, targetId: string) => {
    const without = blocks.map((b) => (b.id === fromId ? { ...b, steps: b.steps.filter((s) => s.id !== step.id) } : b));
    setBlocks(
      targetId === NEW_BLOCK
        ? [...without, newBlock(step)]
        : without.map((b) => (b.id === targetId ? { ...b, steps: [...b.steps, step] } : b)),
    );
  };

  const toDelete = blocks.find((b) => b.id === deleting);

  return (
    <div className="flex flex-col gap-4">
      {blocks.map((block, index) => {
        const next = blocks[index + 1];
        const restAfterLabel = next ? `Rest before ${labelOf(next, index + 1)}` : value.cooldown.length > 0 ? 'Rest before cool-down' : null;
        const targets = [
          ...blocks.flatMap((b, i) => (b.id === block.id ? [] : [{ id: b.id, label: labelOf(b, i) }])),
          ...(full || block.steps.length < 2 ? [] : [{ id: NEW_BLOCK, label: 'A new block' }]),
        ];
        return (
          <section key={block.id} aria-label={labelOf(block, index)} className="rounded-2xl border border-border p-3">
            <div className="mb-3 flex items-center gap-2">
              <span className="shrink-0 text-sm font-semibold uppercase tracking-wide text-accent">Block {index + 1}</span>
              <input
                aria-label={`Name of block ${index + 1}`}
                value={block.name ?? ''}
                maxLength={LIMITS.BLOCK_NAME_MAX}
                onChange={(e) => update(block.id, { name: e.target.value === '' ? null : e.target.value })}
                placeholder="Name (optional)"
                className="focus-ring min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-sm"
              />
              <MoreMenu
                compact
                label={`Block ${index + 1} actions`}
                items={[
                  ...(index > 0 ? [{ label: 'Move up', onSelect: () => setBlocks(move(blocks, index, index - 1)) }] : []),
                  ...(next ? [{ label: 'Move down', onSelect: () => setBlocks(move(blocks, index, index + 1)) }] : []),
                  ...(full
                    ? []
                    : [
                        {
                          label: 'Duplicate block',
                          onSelect: () => setBlocks([...blocks.slice(0, index + 1), duplicateBlock(block), ...blocks.slice(index + 1)]),
                        },
                      ]),
                  ...(blocks.length > 1 ? [{ label: 'Delete block', danger: true, onSelect: () => setDeleting(block.id) }] : []),
                ]}
              />
            </div>

            <div className="mb-3 flex gap-4">
              <div className="flex-1">
                <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted" htmlFor={`rounds-${block.id}`}>
                  Rounds
                </label>
                <input
                  id={`rounds-${block.id}`}
                  type="number"
                  min={1}
                  max={LIMITS.MAX_ROUNDS}
                  value={block.rounds}
                  onChange={(e) => update(block.id, { rounds: Math.max(1, Number(e.target.value) || 1) })}
                  className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
                />
              </div>
              <RestSecondsField
                label="Round rest (sec)"
                hint="Between every round."
                value={block.roundRestSeconds}
                onChange={(roundRestSeconds) => update(block.id, { roundRestSeconds })}
              />
            </div>

            <StepList
              listId={`block-${index}`}
              section="main"
              label="Exercises"
              steps={block.steps}
              onUpdate={(steps) => update(block.id, { steps })}
              emptyHint="Add an exercise, or delete this block, before saving."
              inBlock
              moveTargets={targets}
              onMoveStep={(step, targetId) => moveStep(block.id, step, targetId)}
              stretch={stretch}
            />

            {restAfterLabel && (
              <div className="mt-3 flex">
                <RestSecondsField
                  label={`${restAfterLabel} (sec)`}
                  hint="Once, after the last round of this block."
                  value={block.restAfterSeconds}
                  onChange={(restAfterSeconds) => update(block.id, { restAfterSeconds })}
                />
              </div>
            )}
          </section>
        );
      })}

      <Button type="button" variant="secondary" size="md" disabled={full} onClick={() => setBlocks([...blocks, newBlock(newStep('main', stretch))])}>
        + Add block
      </Button>

      <ConfirmDialog
        open={toDelete !== undefined}
        title="Delete this block?"
        description={toDelete ? `Its ${toDelete.steps.length} exercise${toDelete.steps.length === 1 ? '' : 's'} will be removed too.` : ''}
        confirmLabel="Delete block"
        danger
        initialFocus="cancel"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          setBlocks(blocks.filter((b) => b.id !== deleting));
          setDeleting(null);
        }}
      />
    </div>
  );
}

/**
 * The single workout editor shared by manual creation (app/create) and
 * AI-output review (app/review/[draftId]) — this is what keeps "the app
 * must work with zero AI dependency" true: this component has no idea
 * where `value` came from.
 */
export function WorkoutEditor({ value, onChange }: WorkoutEditorProps) {
  const estimate = estimateWorkoutDuration(value);

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-xl border border-border bg-surface-raised px-4 py-3">
        <span className="text-sm text-text-muted">Estimated duration: </span>
        <span className="font-semibold">
          {formatDuration(estimate.totalSeconds)}
          {estimate.hasManualSteps ? '+' : ''}
        </span>
      </div>

      <div>
        <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">Title</label>
        <input
          value={value.title}
          maxLength={LIMITS.TITLE_MAX}
          onChange={(e) => onChange({ ...value, title: e.target.value })}
          className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
          placeholder="Workout title"
        />
      </div>

      <fieldset>
        <legend className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">Type</legend>
        <div className="flex gap-2">
          {EDITABLE_TYPES.map((type) => {
            const selected = workoutType(value) === type;
            return (
              <label
                key={type}
                className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                  selected ? 'border-current bg-surface-raised ' + TYPE_STYLE[type].text : 'border-border text-text-muted'
                }`}
              >
                <input type="radio" name="workout-type" className="sr-only" checked={selected} onChange={() => onChange({ ...value, type })} />
                <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${TYPE_STYLE[type].dot}`} />
                {TYPE_STYLE[type].label}
              </label>
            );
          })}
        </div>
      </fieldset>

      <StepList
        listId="warmup"
        section="warmup"
        label="Warmup"
        steps={value.warmup}
        onUpdate={(next) => onChange({ ...value, warmup: next })}
        stretch={workoutType(value) === 'stretch'}
        emptyHint="No warmup steps."
      />

      <BlockList value={value} onChange={onChange} />

      <StepList
        listId="cooldown"
        section="cooldown"
        label="Cooldown"
        steps={value.cooldown}
        onUpdate={(next) => onChange({ ...value, cooldown: next })}
        stretch={workoutType(value) === 'stretch'}
        emptyHint="No cooldown steps."
      />

      <div>
        <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">Notes</label>
        <textarea
          value={value.notes ?? ''}
          maxLength={LIMITS.NOTES_MAX}
          onChange={(e) => onChange({ ...value, notes: e.target.value === '' ? null : e.target.value })}
          className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
          rows={2}
          placeholder="Optional notes (equipment, location, etc.)"
        />
      </div>

      <div>
        <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-text-muted">Tags</label>
        <input
          value={value.tags.join(', ')}
          onChange={(e) =>
            onChange({
              ...value,
              tags: e.target.value
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
                .slice(0, LIMITS.MAX_TAGS),
            })
          }
          placeholder="Upper Body, Cardio, ..."
          className="focus-ring w-full rounded-lg border border-border bg-bg px-3 py-2.5"
        />
      </div>
    </div>
  );
}
