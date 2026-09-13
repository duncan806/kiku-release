import type { SoundGroup } from '@kiku/audio';
import type { Urgency } from '@kiku/shared';
import type { MascotAction } from '../behavior/mascotState.ts';
import type { SoundEvent } from '../events/soundEvent.ts';
import type { BehaviorConfig } from '../config/behaviorConfig.ts';

/** A hint from an external calendar. Text only, and entirely optional. */
export interface CalendarHint {
  readonly title: string;
  readonly startsInMinutes: number;
}

export interface JudgmentInput {
  readonly event: SoundEvent;
  readonly recentEvents: readonly SoundEvent[];
  /** Local wall-clock hour, 0..23. Passed in so judgment stays pure. */
  readonly hour: number;
  readonly calendar?: readonly CalendarHint[];
}

/** What the body layer is asked to do about one event. */
export interface Judgment {
  readonly line: string;
  readonly urgency: Urgency;
  readonly action: MascotAction;
}

/**
 * Turns structured metadata into a reaction.
 *
 * MUST be implementable without a network, a model, or a key. The default
 * implementation is deterministic and synchronous, and it is the one that ships.
 */
export interface JudgmentEngine {
  judge(input: JudgmentInput): Judgment;
}

/**
 * The only thing an LLM is ever allowed to see.
 *
 * Note what is absent and must stay absent: no AudioFrame, no samples, no
 * embedding, no transcript. This type is the enforcement mechanism - an LLM
 * adapter takes this and nothing else, so there is no parameter through which
 * audio could reach a network call.
 */
export interface JudgmentTextContext {
  readonly label: string;
  readonly group: SoundGroup;
  readonly urgency: Urgency;
  readonly action: MascotAction;
  readonly hour: number;
  readonly repetitionCount: number;
  readonly taughtName?: string;
  /** The deterministic line, which the enhancer may rephrase but must not contradict. */
  readonly baseLine: string;
}

/**
 * Optional, never required. An implementation may rephrase the speech bubble and
 * must fall back to `context.baseLine` on any failure or timeout.
 */
export interface JudgmentTextEnhancer {
  readonly id: string;
  enhance(context: JudgmentTextContext): Promise<string>;
}

export function toTextContext(input: JudgmentInput, judgment: Judgment): JudgmentTextContext {
  return {
    label: input.event.label,
    group: input.event.group,
    urgency: judgment.urgency,
    action: judgment.action,
    hour: input.hour,
    repetitionCount: input.event.repetitionCount,
    ...(input.event.taught === undefined ? {} : { taughtName: input.event.taught.name }),
    baseLine: judgment.line,
  };
}

/** Shared fallback used when a group has no configured mapping. */
export const FALLBACK_ACTION: MascotAction = 'alert';
export const FALLBACK_URGENCY: Urgency = 1;

export function actionForGroup(config: BehaviorConfig, group: SoundGroup): MascotAction {
  return config.stateByGroup[group] ?? FALLBACK_ACTION;
}

export function urgencyForGroup(config: BehaviorConfig, group: SoundGroup): Urgency {
  return config.urgency[group] ?? FALLBACK_URGENCY;
}
