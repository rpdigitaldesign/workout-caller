'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { v4 as uuid } from 'uuid';
import { useWorkoutTimer } from '@/hooks/useWorkoutTimer';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { useSetResults } from '@/hooks/useSetResults';
import { describeStructure } from '@/lib/workout/blocks';
import { resolveSetResults, segmentSetKey } from '@/lib/workout/setResults';
import { buildSegments, type Segment } from '@/lib/workout/engine';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useSpeechSettings } from '@/hooks/useSpeechSettings';
import { useIntervalAnnouncements } from '@/hooks/useIntervalAnnouncements';
import { GetReadyScreen } from './GetReadyScreen';
import { ExerciseScreen } from './ExerciseScreen';
import { RestScreen } from './RestScreen';
import { PauseOverlay } from './PauseOverlay';
import { CompletionScreen } from './CompletionScreen';
import { EndWorkoutDialog } from './EndWorkoutDialog';
import { Button } from '@/components/ui/Button';
import { TypeBadge } from '@/components/ui/TypeBadge';
import { workoutType } from '@/lib/workout/types';
import { CardioAdjustSheet, type CardioScope, type CardioValues } from './CardioAdjustSheet';
import { formatMiles, totalMiles } from '@/lib/workout/cardio';
import { BackButton } from '@/components/ui/BackButton';
import { AdjustRemainingSheet, type AdjustValues } from './AdjustRemainingSheet';
import { applyAdjustments, countRemaining, type RemainingAdjustment } from '@/lib/workout/adjust';
import { speechController } from '@/lib/speech/speech';
import { toneController } from '@/lib/audio/tones';
import { estimateWorkoutDuration, formatDuration } from '@/lib/workout/duration';
import { saveActiveWorkout, clearActiveWorkout, type ActiveWorkoutRecovery } from '@/lib/offline/localStore';
import { completeWorkoutSession } from '@/lib/offline/syncQueue';
import { createSupabaseBrowserClient } from '@/lib/database/supabaseClient';
import { saveDraft } from '@/lib/workout/draftStore';
import type { Workout } from '@/lib/workout/schema';

export interface ActiveRunProps {
  runId: string;
  workout: Workout;
  templateId: string | null;
  scheduledWorkoutId: string | null;
  isRecovery: boolean;
  recoveryData?: ActiveWorkoutRecovery | null;
  userId: string | null;
}

export function ActiveRun({ runId, workout, templateId, scheduledWorkoutId, isRecovery, recoveryData, userId }: ActiveRunProps) {
  const router = useRouter();
  const { settings, tonesEnabled, getReadySeconds } = useSpeechSettings();
  const timer = useWorkoutTimer(workout, getReadySeconds);
  const [phase, setPhase] = useState<'preview' | 'running'>(isRecovery ? 'running' : 'preview');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leaveFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'synced' | 'queued'>('idle');
  const restoredRef = useRef(false);
  const completionHandledRef = useRef(false);

  const sets = useSetResults(userId, recoveryData?.setResults ?? []);
  // Changes made mid-workout to the rounds still to come (e.g. "50 lb x 8 from now on").
  const [adjustments, setAdjustments] = useState<RemainingAdjustment[]>(recoveryData?.adjustments ?? []);
  const [adjusting, setAdjusting] = useState(false);
  // The whole run as planned right now (the engine holds the same list).
  const plannedSegments = useMemo(() => applyAdjustments(buildSegments(workout), adjustments), [workout, adjustments]);
  const snapshot = timer.snapshot;

  const cardio = workoutType(workout) === 'cardio';
  // The segment whose speed and incline are being changed; the sheet closes itself if the run moves on.
  const [changingIndex, setChangingIndex] = useState<number | null>(null);
  if (changingIndex !== null && changingIndex !== snapshot.segmentIndex) setChangingIndex(null);

  // Which set is the weight for? The set just finished while resting; or, for a set with no
  // rest after it (e.g. the last exercise), the set in progress.
  // For a both-sides exercise the set is logged once, after the right side.
  const weightSegment: Segment | null = cardio
    ? null
    : snapshot.state === 'rest' || snapshot.state === 'roundRest'
      ? snapshot.previousSegment?.kind === 'exercise' && !snapshot.currentSegment?.isSwitch
        ? snapshot.previousSegment
        : null
      : snapshot.state === 'exercise' &&
          snapshot.currentSegment?.side !== 'left' &&
          (snapshot.nextSegment === null || snapshot.nextSegment.kind === 'exercise')
        ? snapshot.currentSegment
        : null;
  const weightProps = (() => {
    if (!weightSegment) return null;
    const setId = segmentSetKey(weightSegment);
    if (setId === null) return null;
    const { logged, suggestion } = sets.entryFor(weightSegment);
    const set = weightSegment.roundNumber !== null && (weightSegment.blockRounds ?? 1) > 1 ? ` · set ${weightSegment.roundNumber}` : '';
    return {
      setId,
      label: `${weightSegment.name}${set}`,
      logged,
      suggestion,
      onLog: (w: number | null) => sets.log(weightSegment, w),
    };
  })();
  // Offer "change the next rounds" when more rounds of the exercise whose weight is being logged remain.
  const weightIndex = weightSegment ? (snapshot.state === 'exercise' ? snapshot.segmentIndex : snapshot.segmentIndex - 1) : -1;
  const remainingRounds =
    weightSegment && weightSegment.stepId !== null ? countRemaining(plannedSegments, weightSegment.stepId, weightIndex) : 0;
  const nextOfExercise =
    remainingRounds > 0 && weightSegment
      ? plannedSegments.find((s, i) => i > weightIndex && s.kind === 'exercise' && s.stepId === weightSegment.stepId)
      : undefined;
  const cardioSegment = cardio && snapshot.state === 'exercise' ? snapshot.currentSegment : null;
  const laterParts =
    cardioSegment && cardioSegment.stepId !== null ? countRemaining(plannedSegments, cardioSegment.stepId, snapshot.segmentIndex) : 0;
  const adjustProps = cardioSegment
    ? { remaining: laterParts, label: 'Change speed or incline', onOpen: () => setChangingIndex(snapshot.segmentIndex) }
    : remainingRounds > 0
      ? { remaining: remainingRounds, onOpen: () => setAdjusting(true) }
      : null;
  const applyCardioChange = (values: CardioValues, scope: CardioScope) => {
    setChangingIndex(null);
    if (!cardioSegment || cardioSegment.stepId === null) return;
    const base = { stepId: cardioSegment.stepId, afterIndex: snapshot.segmentIndex, reps: null, weightLb: null, ...values };
    const changes: RemainingAdjustment[] = [
      ...(scope === 'later' ? [] : [{ ...base, onlyIndex: snapshot.segmentIndex }]),
      ...(scope === 'now' ? [] : [base]),
    ];
    setAdjustments((prev) => [...prev, ...changes]);
    changes.forEach((change) => timer.adjustRemaining(change));
  };
  const applyAdjustmentNow = (values: AdjustValues) => {
    setAdjusting(false);
    if (!weightSegment || weightSegment.stepId === null) return;
    const adjustment: RemainingAdjustment = { stepId: weightSegment.stepId, afterIndex: weightIndex, ...values };
    setAdjustments((prev) => [...prev, adjustment]);
    timer.adjustRemaining(adjustment);
  };
  const isRunActive = phase === 'running' && snapshot.state !== 'idle' && snapshot.state !== 'complete';

  useWakeLock(isRunActive);
  const { leave } = useLeaveGuard(isRunActive, () => {
    timer.pause();
    setConfirmLeave(true);
  });
  useEffect(
    () => () => {
      if (leaveFallbackRef.current) clearTimeout(leaveFallbackRef.current);
    },
    [],
  );
  useIntervalAnnouncements(snapshot, settings, tonesEnabled);

  // Restore a recovered run's exact position once, on mount.
  useEffect(() => {
    if (isRecovery && recoveryData && !restoredRef.current) {
      restoredRef.current = true;
      for (const adjustment of recoveryData.adjustments ?? []) timer.adjustRemaining(adjustment);
      timer.restoreFromRecovery({
        segmentIndex: recoveryData.segmentIndex,
        remainingMs: recoveryData.remainingMs,
        elapsedTotalMsAtSave: recoveryData.elapsedTotalMsAtSave,
        performed: recoveryData.performed,
        legElapsedMs: recoveryData.legElapsedMs,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecovery, recoveryData]);

  // Persist recovery state on meaningful transitions (not every 250ms tick).
  useEffect(() => {
    if (!isRunActive) return;
    void saveActiveWorkout({
      runId,
      workout,
      templateId,
      scheduledWorkoutId,
      getReadySeconds,
      segmentIndex: snapshot.segmentIndex,
      remainingMs: snapshot.remainingMs,
      elapsedTotalMsAtSave: snapshot.elapsedTotalMs,
      setResults: sets.results,
      adjustments,
      performed: snapshot.performed,
      legElapsedMs: snapshot.legElapsedMs,
      savedAt: new Date().toISOString(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.segmentIndex, snapshot.state, sets.results, adjustments]);

  // Handle completion: save the session (offline-safe) and clear recovery state.
  useEffect(() => {
    if (snapshot.state !== 'complete' || completionHandledRef.current) return;
    completionHandledRef.current = true;
    void (async () => {
      await clearActiveWorkout();
      speechController.cancel();

      if (!userId) {
        setSaveState('queued');
        return;
      }

      const status = snapshot.completionReason === 'early' ? 'partial' : 'completed';
      // Sets you did not log are recorded at the exercise's planned weight (if it has one).
      // Finished = every segment is done; ended early = everything before the one in progress.
      const completedSegments = snapshot.completionReason === 'early' ? Math.max(0, snapshot.segmentIndex) : snapshot.totalSegments;
      const finalSetResults = resolveSetResults(applyAdjustments(buildSegments(workout), adjustments), sets.results, completedSegments);
      const client = createSupabaseBrowserClient();
      try {
        const { synced } = await completeWorkoutSession(client, {
          userId,
          templateId,
          scheduledWorkoutId,
          workoutSnapshot: workout,
          title: workout.title,
          startedAt: new Date(Date.now() - snapshot.elapsedTotalMs).toISOString(),
          completedAt: new Date().toISOString(),
          status,
          actualDurationSeconds: Math.round(snapshot.elapsedTotalMs / 1000),
          completedIntervals: snapshot.segmentIndex + 1,
          totalIntervals: snapshot.totalSegments,
          setResults: finalSetResults,
          performed: snapshot.performed,
        });
        setSaveState(synced ? 'synced' : 'queued');
      } catch {
        setSaveState('queued');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.state]);

  useEffect(() => {
    return () => {
      // Leaving the run page entirely (not just pausing) — stop any in-flight speech and release audio.
      speechController.cancel();
    };
  }, []);

  const handleStart = () => {
    // Must happen synchronously inside this click handler — the user gesture required by iOS for audio/speech.
    speechController.prime();
    toneController.init();
    timer.start();
    setPhase('running');
  };

  const handleResume = () => {
    speechController.prime();
    toneController.init();
    timer.resume();
  };

  const handleRepeat = () => {
    const runId = uuid();
    saveDraft(runId, { workout, source: 'manual', templateId, scheduledWorkoutId: null });
    router.push(`/workout/${runId}/run`);
  };

  const handleBack = () => {
    // Go to wherever the owner came from; if there is nothing to go back to, Home.
    if (window.history.length > 1) router.back();
    else router.push('/');
  };

  if (phase === 'preview') {
    const estimate = estimateWorkoutDuration(workout);
    const distance = totalMiles(plannedSegments);
    return (
      <div className="flex h-safe-dvh flex-col items-center overflow-hidden bg-bg px-6 py-8 text-center short:py-3">
        <div className="-mt-3 mb-1 w-full shrink-0 self-start text-left short:-mt-1 short:mb-0">
          <BackButton onClick={handleBack} label="Back, without starting" />
        </div>
        <h1 className="line-clamp-2 shrink-0 text-3xl font-bold short:text-xl">{workout.title}</h1>
        <div className="shrink-0">
          <TypeBadge type={workoutType(workout)} />
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden short:gap-1.5">
          <p className="text-text-muted short:text-sm">
            {describeStructure(workout)} · Estimated {formatDuration(estimate.totalSeconds)}
            {estimate.hasManualSteps ? '+' : ''}
            {cardio && distance.miles > 0 ? ` · ${formatMiles(distance.miles)}${distance.partial ? '+' : ''}` : ''}
          </p>
          <p className="line-clamp-2 max-w-sm text-sm text-text-muted short:hidden">
            For the most reliable timing, keep Workout Caller open while exercising.
          </p>
        </div>

        <Button size="lg" onClick={handleStart} className="shrink-0 short:min-h-10 short:py-2 short:text-sm">
          Start Workout
        </Button>
      </div>
    );
  }

  if (snapshot.state === 'complete') {
    return (
      <CompletionScreen
        snapshot={snapshot}
        synced={saveState === 'synced' ? true : saveState === 'queued' ? false : null}
        onDone={() => router.push('/')}
        onRepeat={handleRepeat}
      />
    );
  }

  return (
    <>
      {snapshot.state === 'preparing' && <GetReadyScreen snapshot={snapshot} />}
      {snapshot.state === 'exercise' && (
        <ExerciseScreen
          snapshot={snapshot}
          onPause={timer.pause}
          onSkip={timer.skipForward}
          onPrevious={timer.skipBackward}
          onAdvanceManual={timer.advanceManualStep}
          weight={weightProps}
          adjust={adjustProps}
        />
      )}
      {(snapshot.state === 'rest' || snapshot.state === 'roundRest') && (
        <RestScreen
          snapshot={snapshot}
          onPause={timer.pause}
          onSkip={timer.skipForward}
          onPrevious={timer.skipBackward}
          weight={weightProps}
          adjust={adjustProps}
        />
      )}
      {snapshot.state === 'paused' && (
        <PauseOverlay snapshot={snapshot} onResume={handleResume} onEndEarly={() => setConfirmEnd(true)} />
      )}
      {adjusting && weightSegment && nextOfExercise && (
        <AdjustRemainingSheet
          key={`${weightSegment.stepId}-${weightIndex}`}
          open
          exerciseName={weightSegment.name}
          remaining={remainingRounds}
          current={{ reps: nextOfExercise.reps, durationSeconds: nextOfExercise.durationSeconds, weightLb: nextOfExercise.weightLb }}
          onApply={applyAdjustmentNow}
          onClose={() => setAdjusting(false)}
        />
      )}
      {cardioSegment && changingIndex === snapshot.segmentIndex && (
        <CardioAdjustSheet segment={cardioSegment} later={laterParts} onApply={applyCardioChange} onClose={() => setChangingIndex(null)} />
      )}
      <ConfirmDialog
        open={confirmLeave}
        title="Leave this workout?"
        description="Your workout is paused, not lost. You can pick it up again from the Home screen."
        confirmLabel="Leave"
        cancelLabel="Keep going"
        danger
        initialFocus="cancel"
        onCancel={() => setConfirmLeave(false)}
        onConfirm={() => {
          setConfirmLeave(false);
          leave();
          // If there was no earlier page to go back to, fall back to Home.
          leaveFallbackRef.current = setTimeout(() => router.push('/'), 400);
        }}
      />
      <EndWorkoutDialog
        open={confirmEnd}
        onContinue={() => setConfirmEnd(false)}
        onSavePartial={() => {
          setConfirmEnd(false);
          timer.endEarly();
        }}
        onDiscard={async () => {
          setConfirmEnd(false);
          await clearActiveWorkout();
          speechController.cancel();
          router.push('/');
        }}
      />
    </>
  );
}
