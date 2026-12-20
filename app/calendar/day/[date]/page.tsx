'use client';

import { BackButton } from '@/components/ui/BackButton';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { v4 as uuid } from 'uuid';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MoreMenu } from '@/components/ui/MoreMenu';
import { QuickAddSheet } from '@/components/calendar/QuickAddSheet';
import { useAuthUser } from '@/hooks/useAuthUser';
import { createSupabaseBrowserClient } from '@/lib/database/supabaseClient';
import {
  listScheduledWorkoutsOnDate,
  rescheduleWorkout,
  reorderScheduledWorkouts,
  skipScheduledWorkout,
  deleteScheduledWorkout,
} from '@/lib/database/scheduled';
import { listSessionsBetween } from '@/lib/database/sessions';
import { TypeBadge } from '@/components/ui/TypeBadge';
import { TYPE_STYLE, workoutType } from '@/lib/workout/types';
import { saveDraft } from '@/lib/workout/draftStore';
import { formatDuration } from '@/lib/workout/duration';
import type { ScheduledWorkout, WorkoutSession } from '@/lib/workout/schema';

/**
 * One planned workout. When `reorderable`, it can be dragged by its ☰ handle (or with the keyboard:
 * focus the handle, press Space, use the arrow keys, press Space again) to change the day's order.
 */
function ScheduledCard({
  item,
  onChanged,
  reorderable,
}: {
  item: ScheduledWorkout;
  onChanged: () => void;
  reorderable: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !reorderable });
  const router = useRouter();
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [newDate, setNewDate] = useState(item.scheduledDate);

  const handleStart = () => {
    const runId = uuid();
    saveDraft(runId, { workout: item.workoutSnapshot, source: 'manual', templateId: item.templateId, scheduledWorkoutId: item.id });
    router.push(`/workout/${runId}/run`);
  };

  return (
    <Card
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${TYPE_STYLE[workoutType(item.workoutSnapshot)].stripe} ${isDragging ? 'relative z-10 opacity-60' : ''}`}
    >
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
          Scheduled <TypeBadge type={workoutType(item.workoutSnapshot)} />
        </p>
        {reorderable && (
          <button
            type="button"
            aria-label={`Reorder: ${item.title}`}
            {...attributes}
            {...listeners}
            className="focus-ring -mr-1 -mt-1 flex h-11 w-11 shrink-0 touch-none select-none cursor-grab items-center justify-center rounded-lg text-text-muted hover:text-text active:cursor-grabbing"
          >
            ☰
          </button>
        )}
      </div>
      <h3 className="text-lg font-semibold">{item.title}</h3>
      {item.scheduledTime && <p className="text-text-muted">{item.scheduledTime}</p>}
      {item.notes && <p className="mt-1 text-sm text-text-muted">{item.notes}</p>}
      <div className="mt-3 flex items-center gap-2">
        <Button size="md" onClick={handleStart} className="flex-1">
          Start
        </Button>
        <Button size="md" variant="secondary" onClick={() => router.push(`/calendar/scheduled/${item.id}`)}>
          Edit
        </Button>
        <MoreMenu
          items={[
            { label: 'Reschedule', onSelect: () => setRescheduling((v) => !v) },
            { label: 'Skip', onSelect: () => setConfirmSkip(true) },
            { label: 'Delete', danger: true, onSelect: () => setConfirmDelete(true) },
          ]}
        />
      </div>
      {rescheduling && (
        <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="focus-ring rounded-lg border border-border bg-bg px-3 py-2"
          />
          <Button
            size="md"
            onClick={async () => {
              const client = createSupabaseBrowserClient();
              await rescheduleWorkout(client, item.id, newDate, item.scheduledTime, item.scheduledDate);
              setRescheduling(false);
              onChanged();
            }}
          >
            Move
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirmSkip}
        title="Skip this workout?"
        description="It stays in your history as skipped — nothing is deleted."
        confirmLabel="Skip"
        onConfirm={async () => {
          const client = createSupabaseBrowserClient();
          await skipScheduledWorkout(client, item.id);
          setConfirmSkip(false);
          onChanged();
        }}
        onCancel={() => setConfirmSkip(false)}
      />
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this scheduled workout?"
        description="It is removed from your calendar as though it was never scheduled. This cannot be undone. (To keep a record instead, use Skip.)"
        confirmLabel="Delete"
        cancelLabel="Keep it"
        danger
        initialFocus="cancel"
        onConfirm={async () => {
          const client = createSupabaseBrowserClient();
          await deleteScheduledWorkout(client, item.id);
          setConfirmDelete(false);
          onChanged();
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </Card>
  );
}

function CompletedCard({ session }: { session: WorkoutSession }) {
  const router = useRouter();
  return (
    <Card className={TYPE_STYLE[workoutType(session.workoutSnapshot)].stripe}>
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
        {session.status === 'partial' ? 'Partial' : 'Completed'} <TypeBadge type={workoutType(session.workoutSnapshot)} />
      </p>
      <h3 className="text-lg font-semibold">{session.title}</h3>
      <p className="text-text-muted">
        {new Date(session.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
        {session.actualDurationSeconds !== null ? ` · ${formatDuration(session.actualDurationSeconds)}` : ''}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="md" variant="secondary" onClick={() => router.push(`/history/${session.id}`)}>
          View
        </Button>
        <Button
          size="md"
          variant="secondary"
          onClick={() => {
            const runId = uuid();
            saveDraft(runId, { workout: session.workoutSnapshot, source: 'manual', templateId: session.templateId });
            router.push(`/workout/${runId}/run`);
          }}
        >
          Repeat
        </Button>
        <Button
          size="md"
          variant="secondary"
          onClick={() => {
            const draftId = uuid();
            saveDraft(draftId, { workout: session.workoutSnapshot, source: 'modified', originalWorkout: session.workoutSnapshot });
            router.push(`/review/${draftId}`);
          }}
        >
          Modify
        </Button>
      </div>
    </Card>
  );
}

export default function DayDetailsPage() {
  const params = useParams<{ date: string }>();
  const router = useRouter();
  const user = useAuthUser();
  const [scheduled, setScheduled] = useState<ScheduledWorkout[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [quickAdd, setQuickAdd] = useState(false);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const refresh = () => {
    if (!user) return;
    const client = createSupabaseBrowserClient();
    void Promise.all([
      listScheduledWorkoutsOnDate(client, user.id, params.date),
      listSessionsBetween(client, user.id, `${params.date}T00:00:00.000Z`, `${params.date}T23:59:59.999Z`),
    ]).then(([s, sess]) => {
      setScheduled(s.filter((x) => x.status !== 'completed'));
      setSessions(sess);
      setLoaded(true);
    });
  };

  useEffect(refresh, [user, params.date]);

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = scheduled.findIndex((x) => x.id === active.id);
    const to = scheduled.findIndex((x) => x.id === over.id);
    if (from < 0 || to < 0) return;
    const next = arrayMove(scheduled, from, to);
    setScheduled(next); // show the new order straight away
    setReorderError(null);
    try {
      await reorderScheduledWorkouts(
        createSupabaseBrowserClient(),
        next.map((x) => x.id),
      );
    } catch {
      setReorderError('Could not save the new order. It has been put back.');
      refresh();
    }
  };

  const label = new Date(params.date + 'T00:00:00').toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-2">
        <BackButton onClick={() => router.push('/calendar')} label="Back to Calendar" />
      </div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">{label}</h1>
        <Button onClick={() => setQuickAdd(true)}>Schedule Workout</Button>
      </div>

      {loaded && scheduled.length === 0 && sessions.length === 0 && (
        <p className="text-text-muted">Nothing on this day.</p>
      )}

      <div className="flex flex-col gap-4">
        {sessions.map((s) => (
          <CompletedCard key={s.id} session={s} />
        ))}
        <DndContext id="day-order" sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={scheduled.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            {scheduled.map((s) => (
              <ScheduledCard key={s.id} item={s} onChanged={refresh} reorderable={scheduled.length > 1} />
            ))}
          </SortableContext>
        </DndContext>
      </div>
      {reorderError && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {reorderError}
        </p>
      )}

      <QuickAddSheet
        open={quickAdd}
        date={params.date}
        onClose={() => setQuickAdd(false)}
        onScheduled={() => {
          setQuickAdd(false);
          refresh();
        }}
      />
    </div>
  );
}
