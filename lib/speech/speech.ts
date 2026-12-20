import type { Segment, TimerSnapshot } from '@/lib/workout/engine';
import { isCardioPart, spokenIncline, spokenMiles, spokenSpeed, spokenTime } from '@/lib/workout/cardio';

export type CountdownAnnouncementSetting = 'off' | 'last3' | 'last5';
export type RestAnnouncementStyle = 'restOnly' | 'restAndNext';

export interface SpeechSettings {
  voiceAnnouncementsEnabled: boolean;
  countdownAnnouncements: CountdownAnnouncementSetting;
  announceDuration: boolean;
  restAnnouncementStyle: RestAnnouncementStyle;
  voiceURI: string | null;
  rate: number;
  volume: number;
}

export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = {
  voiceAnnouncementsEnabled: true,
  countdownAnnouncements: 'last3',
  announceDuration: true,
  restAnnouncementStyle: 'restAndNext',
  voiceURI: null,
  rate: 1.0,
  volume: 1.0,
};

/**
 * Thin, cancel-safe wrapper around window.speechSynthesis. Every speak()
 * call cancels any in-flight utterance first — this is what the spec
 * requires to prevent overlapping/duplicate announcements across a fast
 * skip or interval transition. A module-level singleton is appropriate
 * here: there is exactly one active workout run at a time, and
 * speechSynthesis itself is a single global resource in the browser.
 */
class SpeechController {
  private settings: SpeechSettings = DEFAULT_SPEECH_SETTINGS;

  updateSettings(settings: SpeechSettings): void {
    this.settings = settings;
  }

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  /** Must be called synchronously inside the Start Workout click handler (a user gesture) to satisfy iOS's speech-synthesis activation requirement. */
  prime(): void {
    if (!this.isSupported()) return;
    const utterance = new SpeechSynthesisUtterance('');
    utterance.volume = 0;
    window.speechSynthesis.speak(utterance);
  }

  speak(text: string): void {
    if (!this.settings.voiceAnnouncementsEnabled || !this.isSupported() || text.trim() === '') return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = this.settings.rate;
    utterance.volume = this.settings.volume;
    if (this.settings.voiceURI) {
      const voice = window.speechSynthesis.getVoices().find((v) => v.voiceURI === this.settings.voiceURI);
      if (voice) utterance.voice = voice;
    }
    window.speechSynthesis.speak(utterance);
  }

  cancel(): void {
    if (this.isSupported()) window.speechSynthesis.cancel();
  }
}

export const speechController = new SpeechController();

/** Builds the short announcement text for entering a new segment. */
export function buildSegmentAnnouncement(
  segment: Segment,
  settings: SpeechSettings,
  nextSegment: Segment | null,
): string {
  if (segment.announce) return segment.announce;

  if (segment.kind === 'rest' || segment.kind === 'roundRest') {
    if (segment.isSwitch) return 'Switch sides.';
    if (settings.restAnnouncementStyle === 'restAndNext' && nextSegment) {
      return `Rest. Next: ${nextSegment.name}.`;
    }
    return 'Rest.';
  }

  if (isCardioPart(segment)) {
    const amount =
      segment.distanceMiles != null
        ? spokenMiles(segment.distanceMiles)
        : settings.announceDuration && segment.durationSeconds !== null
          ? spokenTime(segment.durationSeconds)
          : '';
    return sentences([segment.name, describeEffort(segment), amount]);
  }

  const weight = segment.weightLb !== null ? ` ${spokenWeight(segment.weightLb)}.` : '';
  const name = segment.side === 'left' || segment.side === 'right' ? `${segment.name}, ${segment.side} side` : segment.name;
  const eachSide = segment.side === 'each' ? ' each side' : '';
  if (segment.reps !== null) {
    return `${name}. ${segment.reps} reps${eachSide}.${weight}`;
  }
  if (settings.announceDuration && segment.durationSeconds !== null) {
    return `${name}. ${segment.durationSeconds} seconds.${weight}`;
  }
  return `${name}${eachSide ? `,${eachSide}` : ''}.${weight}`;
}

function sentences(parts: string[]): string {
  return parts
    .filter(Boolean)
    .map((p) => `${p.charAt(0).toUpperCase()}${p.slice(1)}.`)
    .join(' ');
}

/** "6 miles per hour, incline 2 percent", or whichever of the two is set. */
export function describeEffort(segment: Segment): string {
  return [
    segment.speedMph != null ? spokenSpeed(segment.speedMph) : '',
    segment.inclinePct != null ? spokenIncline(segment.inclinePct) : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** How long before a cardio change the warning is spoken. */
export const HEADS_UP_SECONDS = 10;

/**
 * The warning before a cardio part changes: what is coming, or that the workout is about to
 * end. "" when this isn't cardio, the part is too short to warn in, or nothing changes.
 */
export function buildHeadsUp(current: Segment, next: Segment | null): string {
  if (!isCardioPart(current) && !(next && isCardioPart(next))) return '';
  if (current.durationSeconds === null || current.durationSeconds < HEADS_UP_SECONDS * 2) return '';
  if (!next) return `${HEADS_UP_SECONDS} seconds left.`;
  if (next.name === current.name && next.speedMph === current.speedMph && next.inclinePct === current.inclinePct) return '';
  return `In ${HEADS_UP_SECONDS} seconds: ${[next.name, describeEffort(next)].filter(Boolean).join(', ')}.`;
}

/** "40 pounds", "1 pound", "27.5 pounds" — how a planned weight is read out. */
export function spokenWeight(lb: number): string {
  return `${lb} ${lb === 1 ? 'pound' : 'pounds'}`;
}

/**
 * "Block 2. Round 1." — what to say before an exercise when a new block or round starts;
 * "" when neither changed. Blocks are only mentioned when the workout has more than one, and
 * then a one-round block is not called "Round 1".
 */
export function buildPositionAnnouncement(
  now: Pick<TimerSnapshot, 'state' | 'roundNumber' | 'totalRounds' | 'blockNumber' | 'totalBlocks' | 'currentSegment'>,
  before: { roundNumber: number | null; blockNumber: number | null } | null,
): string {
  if (now.state !== 'exercise' || now.roundNumber === null) return '';
  const blockChanged = now.totalBlocks > 1 && now.blockNumber !== before?.blockNumber;
  const roundChanged = blockChanged || now.roundNumber !== before?.roundNumber;
  const parts: string[] = [];
  if (blockChanged) {
    const name = now.currentSegment?.blockName;
    parts.push(name ? `Block ${now.blockNumber}, ${name}.` : `Block ${now.blockNumber}.`);
  }
  if (roundChanged && (now.totalBlocks === 1 || now.totalRounds > 1)) parts.push(buildRoundAnnouncement(now.roundNumber));
  return parts.join(' ');
}

export function buildRoundAnnouncement(roundNumber: number): string {
  return `Round ${roundNumber}.`;
}

const COUNTDOWN_THRESHOLD: Record<CountdownAnnouncementSetting, number> = {
  off: 0,
  last3: 3,
  last5: 5,
};

/** Whole seconds (descending) that should be spoken as the segment nears its end, per the countdown setting. */
export function countdownThresholdSeconds(setting: CountdownAnnouncementSetting): number {
  return COUNTDOWN_THRESHOLD[setting];
}
