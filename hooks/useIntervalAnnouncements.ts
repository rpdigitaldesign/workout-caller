'use client';

import { useEffect, useRef } from 'react';
import type { TimerSnapshot } from '@/lib/workout/engine';
import { speechController, buildSegmentAnnouncement, countdownThresholdSeconds, buildPositionAnnouncement, buildHeadsUp, describeEffort, HEADS_UP_SECONDS, type SpeechSettings } from '@/lib/speech/speech';
import { toneController } from '@/lib/audio/tones';

interface PrevState {
  segmentIndex: number;
  state: TimerSnapshot['state'];
  roundNumber: number | null;
  blockNumber: number | null;
  effort: string;
}

/**
 * The single place that drives speech + tone side effects for an active
 * run, by diffing consecutive timer snapshots. Deliberately NOT inside
 * WorkoutEngine itself (keeps the engine pure/testable with zero I/O).
 * At most one speechController.speak() call happens per effect run — if
 * multiple things would announce at once (e.g. "Workout starting" and the
 * first get-ready number), they're combined into a single utterance
 * rather than issued as separate speak() calls that would cancel each
 * other mid-sentence.
 */
export function useIntervalAnnouncements(snapshot: TimerSnapshot, settings: SpeechSettings, tonesEnabled: boolean) {
  const prevRef = useRef<PrevState | null>(null);
  const lastCountdownSecondRef = useRef<number | null>(null);
  const announcedStartRef = useRef(false);
  /** Which segment the "in 10 seconds" warning has been given for. */
  const headsUpRef = useRef<number | null>(null);

  useEffect(() => {
    toneController.setEnabled(tonesEnabled);
  }, [tonesEnabled]);

  useEffect(() => {
    const prev = prevRef.current;
    const speechParts: string[] = [];

    if (snapshot.state === 'preparing' && !announcedStartRef.current) {
      announcedStartRef.current = true;
      speechParts.push('Workout starting.');
    }

    if (snapshot.state === 'preparing' && snapshot.remainingMs !== null) {
      const wholeSecond = Math.ceil(snapshot.remainingMs / 1000);
      if (wholeSecond > 0 && wholeSecond <= 5 && wholeSecond !== lastCountdownSecondRef.current) {
        lastCountdownSecondRef.current = wholeSecond;
        speechParts.push(String(wholeSecond));
      }
    }

    const isTimedState = snapshot.state === 'exercise' || snapshot.state === 'rest' || snapshot.state === 'roundRest';
    const enteredNewSegment = isTimedState && (!prev || prev.segmentIndex !== snapshot.segmentIndex || prev.state !== snapshot.state);

    if (enteredNewSegment && snapshot.currentSegment) {
      lastCountdownSecondRef.current = null;
      const base = buildSegmentAnnouncement(snapshot.currentSegment, settings, snapshot.nextSegment);
      const heading = buildPositionAnnouncement(snapshot, prev);
      speechParts.push(heading ? `${heading} ${base}` : base);
      if (snapshot.state === 'exercise') toneController.playExerciseStart();
      else toneController.playRestStart();
    } else if (isTimedState && !snapshot.isManualAdvance && snapshot.remainingMs !== null) {
      const threshold = countdownThresholdSeconds(settings.countdownAnnouncements);
      const wholeSecond = Math.ceil(snapshot.remainingMs / 1000);
      if (threshold > 0 && wholeSecond >= 1 && wholeSecond <= threshold && wholeSecond !== lastCountdownSecondRef.current) {
        lastCountdownSecondRef.current = wholeSecond;
        speechParts.push(String(wholeSecond));
      }
    }

    const current = snapshot.currentSegment;
    const effort = current ? describeEffort(current) : '';
    if (!enteredNewSegment && snapshot.state === 'exercise' && current) {
      // Speed or incline changed on the part being done.
      if (prev && effort && effort !== prev.effort) speechParts.push(`${effort.charAt(0).toUpperCase()}${effort.slice(1)}.`);
    }
    if (snapshot.state === 'exercise' && current && snapshot.remainingMs !== null) {
      const wholeSecond = Math.ceil(snapshot.remainingMs / 1000);
      if (wholeSecond > HEADS_UP_SECONDS) {
        if (headsUpRef.current === snapshot.segmentIndex) headsUpRef.current = null;
      } else if (wholeSecond > HEADS_UP_SECONDS - 3 && headsUpRef.current !== snapshot.segmentIndex) {
        headsUpRef.current = snapshot.segmentIndex;
        const warning = buildHeadsUp(current, snapshot.nextSegment);
        if (warning) speechParts.push(warning);
      }
    }

    if (snapshot.state === 'complete' && prev?.state !== 'complete') {
      speechParts.push('Workout complete.');
      toneController.playWorkoutComplete();
    }

    if (speechParts.length > 0) {
      speechController.speak(speechParts.join(' '));
    }

    prevRef.current = {
      segmentIndex: snapshot.segmentIndex,
      state: snapshot.state,
      roundNumber: snapshot.roundNumber,
      blockNumber: snapshot.blockNumber,
      effort,
    };
  });
}
