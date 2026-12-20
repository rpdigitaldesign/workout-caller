'use client';

import { TypeBadge } from '@/components/ui/TypeBadge';
import { formatMiles, totalMiles } from '@/lib/workout/cardio';
import { buildSegments } from '@/lib/workout/engine';
import { canAiModify, TYPE_STYLE, workoutType } from '@/lib/workout/types';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { v4 as uuid } from 'uuid';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MoreMenu } from '@/components/ui/MoreMenu';
import { ScheduleSheet } from '@/components/calendar/ScheduleSheet';
import { useAuthUser } from '@/hooks/useAuthUser';
import { createSupabaseBrowserClient } from '@/lib/database/supabaseClient';
import { deleteTemplate, duplicateTemplate } from '@/lib/database/templates';
import { scheduleWorkoutOnDates } from '@/lib/database/scheduled';
import { describeLastDone, type TemplateUsage } from '@/lib/workout/templateList';
import { describeStructure } from '@/lib/workout/blocks';
import { saveDraft } from '@/lib/workout/draftStore';
import type { ModifyWorkoutResult, WorkoutTemplate } from '@/lib/workout/schema';
import { formatDuration, estimateWorkoutDuration } from '@/lib/workout/duration';

export function TemplateCard({
  template,
  usage,
  onChanged,
}: {
  template: WorkoutTemplate;
  usage: TemplateUsage | undefined;
  onChanged: () => void;
}) {
  const router = useRouter();
  const user = useAuthUser();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [modifying, setModifying] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const estimate = estimateWorkoutDuration(template.workout);
  const distance =
    template.workout.type === 'cardio'
      ? totalMiles(buildSegments(template.workout).filter((segment) => segment.kind === 'exercise'))
      : { miles: 0, partial: false };

  const handleStart = () => {
    const runId = uuid();
    saveDraft(runId, { workout: template.workout, source: 'manual', templateId: template.id });
    router.push(`/workout/${runId}/run`);
  };

  const handleDuplicate = async () => {
    if (!user) return;
    const client = createSupabaseBrowserClient();
    await duplicateTemplate(client, template.id, user.id);
    onChanged();
  };

  const handleDelete = async () => {
    const client = createSupabaseBrowserClient();
    await deleteTemplate(client, template.id);
    setConfirmDelete(false);
    onChanged();
  };

  const handleApplyModification = async () => {
    setApplying(true);
    setError(null);
    try {
      const response = await fetch('/api/modify-workout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workout: template.workout, instruction }),
      });
      const result = (await response.json()) as ModifyWorkoutResult;
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const draftId = uuid();
      saveDraft(draftId, {
        workout: result.workout,
        source: 'modified',
        parentTemplateId: template.id,
        originalWorkout: template.workout,
      });
      router.push(`/review/${draftId}`);
    } catch {
      setError('The AI modifier is temporarily unavailable.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <Card className={`p-3 ${TYPE_STYLE[workoutType(template.workout)].stripe}`}>
      <h3 className="truncate text-base font-semibold leading-snug">{template.workout.title}</h3>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-muted">
        <TypeBadge type={workoutType(template.workout)} />
        <span>
          {describeStructure(template.workout)} · {formatDuration(estimate.totalSeconds)}
          {estimate.hasManualSteps ? '+' : ''}
          {distance.miles > 0 ? ` · ${formatMiles(distance.miles)}${distance.partial ? '+' : ''}` : ''} · {describeLastDone(usage?.lastAt)}
          {usage && usage.count > 1 ? ` · done ${usage.count} times` : ''}
        </span>
        {template.workout.tags.map((tag) => (
          <span key={tag} className="rounded-full bg-surface-raised px-2 py-0.5 text-xs text-text-muted">
            {tag}
          </span>
        ))}
      </p>

      <div className="mt-2 flex items-center gap-2">
        <Button size="md" onClick={() => setScheduling(true)} className="min-h-10 flex-1 py-1.5">
          Schedule
        </Button>
        <Button
          size="md"
          variant="secondary"
          onClick={() => router.push(`/workouts/${template.id}`)}
          className="min-h-10 flex-1 py-1.5"
        >
          Edit
        </Button>
        <MoreMenu
          compact
          items={[
            { label: 'Start Now', onSelect: handleStart },
            { label: 'Duplicate', onSelect: () => void handleDuplicate() },
            // The AI only understands one list of exercises, so it is not offered for several blocks.
            ...(canAiModify(template.workout)
              ? [{ label: 'Create Modified Version', onSelect: () => setModifying((v) => !v) }]
              : []),
            { label: 'Delete', danger: true, onSelect: () => setConfirmDelete(true) },
          ]}
        />
      </div>

      {modifying && (
        <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="e.g. replace push-ups with chest presses"
            className="focus-ring rounded-lg border border-border bg-bg px-3 py-2.5"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <Button size="md" onClick={handleApplyModification} disabled={applying || instruction.trim() === ''}>
            {applying ? 'Applying…' : 'Apply'}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this template?"
        description="This cannot be undone. History and scheduled workouts that already used it are unaffected."
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
      <ScheduleSheet
        open={scheduling}
        workoutTitle={template.workout.title}
        onClose={() => setScheduling(false)}
        onConfirm={async ({ dates, time, notes }) => {
          if (!user) return;
          const client = createSupabaseBrowserClient();
          await scheduleWorkoutOnDates(client, {
            userId: user.id,
            templateId: template.id,
            workoutSnapshot: template.workout,
            title: template.workout.title,
            dates,
            scheduledTime: time,
            notes,
          });
          router.push('/calendar');
        }}
      />
    </Card>
  );
}
