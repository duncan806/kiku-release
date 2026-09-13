import type { Clock, Timestamp } from '@kiku/shared';
import { createId, systemClock } from '@kiku/shared';
import type { FeedbackConfig } from '../config/behaviorConfig.ts';
import type { SoundEvent } from '../events/soundEvent.ts';
import type { AskReason, FeedbackRequest } from './feedback.ts';
import { FEEDBACK_QUESTIONS } from './feedback.ts';
import { LINES_BY_LABEL } from '../judgment/lines.ts';

export interface FeedbackPolicyOptions {
  readonly config: FeedbackConfig;
  readonly clock?: Clock;
}

export interface ConsiderInput {
  readonly event: SoundEvent;
  /** True when an embedding is available, so naming the sound would stick. */
  readonly canTeach: boolean;
}

/**
 * Decides whether to ask the user what a sound was.
 *
 * The hard part is not deciding *when* asking is useful - it almost always is -
 * but deciding when to shut up. A mascot that interrogates you after every
 * sound gets muted within a day, and a muted Kiku helps nobody. So every
 * trigger is subject to a cooldown, an hourly cap, and a rule against asking
 * about the same label twice.
 *
 * All of it is data-driven from `config/behavior.json`.
 */
export class FeedbackPolicy {
  #config: FeedbackConfig;
  readonly #clock: Clock;

  /** Labels Kiku has already asked about; asking again is nagging. */
  #askedLabels = new Set<string>();
  /** Labels the user has confirmed or named. Settled - never ask again. */
  #knownLabels = new Set<string>();
  /** When recent questions were asked, for the hourly cap and the cooldown. */
  #askTimes: Timestamp[] = [];
  #eventsSinceAsk = 0;

  constructor(options: FeedbackPolicyOptions) {
    this.#config = options.config;
    this.#clock = options.clock ?? systemClock;
  }

  setConfig(config: FeedbackConfig): void {
    this.#config = config;
  }

  /** Null means "not now". */
  consider(input: ConsiderInput): FeedbackRequest | null {
    const { event } = input;
    this.#eventsSinceAsk += 1;

    // Already identified by the user: there is nothing to ask.
    if (event.taught !== undefined) return null;

    const now = this.#clock.now();
    if (!this.#withinRateLimits(now)) return null;

    const reason = this.#reasonFor(event);
    if (reason === null) return null;

    this.#noteAsked(event.label, now);

    const suggestion = LINES_BY_LABEL[event.label.trim().toLowerCase()] ?? null;
    const timeoutSeconds = this.#config.promptTimeoutSeconds;

    return {
      id: createId('ask'),
      eventId: event.id,
      label: event.label,
      group: event.group,
      reason,
      question: FEEDBACK_QUESTIONS[reason],
      // An unknown sound has nothing to suggest, so do not invent one.
      suggestion: reason === 'unknown-sound' ? null : suggestion,
      canTeach: input.canTeach,
      askedAt: now,
      expiresAt: timeoutSeconds > 0 ? now + timeoutSeconds * 1000 : Number.POSITIVE_INFINITY,
    };
  }

  /** The user answered, so this label is settled. */
  markKnown(label: string): void {
    const key = normalize(label);
    this.#knownLabels.add(key);
    this.#askedLabels.add(key);
  }

  reset(): void {
    this.#askedLabels.clear();
    this.#knownLabels.clear();
    this.#askTimes = [];
    this.#eventsSinceAsk = 0;
  }

  #reasonFor(event: SoundEvent): AskReason | null {
    const config = this.#config;
    const key = normalize(event.label);

    if (this.#knownLabels.has(key)) return null;

    // Kiku heard something it cannot place at all. This is the most valuable
    // question to ask and the least annoying, because the alternative is a
    // shrug.
    if (config.askOnUnknownGroup && event.group === 'unknown') {
      return 'unknown-sound';
    }

    if (config.askOnNovelLabel && !this.#askedLabels.has(key)) {
      return 'novel-label';
    }

    // A 0 threshold means "not measured yet", so this trigger stays off rather
    // than firing on everything.
    if (config.lowConfidenceBelow > 0 && event.confidence < config.lowConfidenceBelow) {
      return 'low-confidence';
    }

    // The occasional spot-check, so Kiku keeps learning about sounds it already
    // believes it knows.
    if (config.periodicEveryNEvents > 0 && this.#eventsSinceAsk >= config.periodicEveryNEvents) {
      return 'periodic';
    }

    return null;
  }

  #withinRateLimits(now: Timestamp): boolean {
    const { cooldownSeconds, maxAsksPerHour } = this.#config;

    const last = this.#askTimes.at(-1);
    if (cooldownSeconds > 0 && last !== undefined && now - last < cooldownSeconds * 1000) {
      return false;
    }

    if (maxAsksPerHour > 0) {
      const hourAgo = now - 60 * 60 * 1000;
      const recent = this.#askTimes.filter((time) => time >= hourAgo);
      if (recent.length >= maxAsksPerHour) return false;
    }

    return true;
  }

  #noteAsked(label: string, now: Timestamp): void {
    this.#askedLabels.add(normalize(label));
    // Keep only the last hour; this array must not grow with uptime.
    const hourAgo = now - 60 * 60 * 1000;
    this.#askTimes = [...this.#askTimes.filter((time) => time >= hourAgo), now];
    this.#eventsSinceAsk = 0;
  }
}

function normalize(label: string): string {
  return label.trim().toLowerCase();
}
