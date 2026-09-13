import type { Urgency } from '@kiku/shared';
import { urgencyFrom } from '@kiku/shared';
import type { BehaviorConfig } from '../config/behaviorConfig.ts';
import type { Judgment, JudgmentEngine, JudgmentInput } from './judgment.ts';
import { actionForGroup, urgencyForGroup } from './judgment.ts';
import {
  LINES_BY_GROUP,
  LINES_BY_LABEL,
  LINE_UNCLASSIFIED,
  lineForRepetition,
  lineForTaughtSound,
} from './lines.ts';

/** Hour at which a sound is treated as unusual enough to notice harder. */
const QUIET_HOURS_START = 23;
const QUIET_HOURS_END = 6;

/**
 * The default judgment engine: local, deterministic, no model, no network.
 *
 * Everything tunable comes from `config/behavior.json`. The only hard-coded
 * adjustment is the quiet-hours nudge below, which is a behaviour rule rather
 * than a measured threshold.
 */
export class LocalJudgmentEngine implements JudgmentEngine {
  #config: BehaviorConfig;

  constructor(config: BehaviorConfig) {
    this.#config = config;
  }

  setConfig(config: BehaviorConfig): void {
    this.#config = config;
  }

  judge(input: JudgmentInput): Judgment {
    const { event } = input;
    const action = actionForGroup(this.#config, event.group);
    const urgency = this.#urgencyFor(input);
    const line = lineForRepetition(this.#lineFor(input), event.repetitionCount);

    return { line, urgency, action };
  }

  #lineFor(input: JudgmentInput): string {
    const { event } = input;

    // A sound the user taught Kiku beats anything the generic model says.
    if (event.taught !== undefined) {
      return lineForTaughtSound(event.taught.name);
    }

    const byLabel = LINES_BY_LABEL[event.label.trim().toLowerCase()];
    if (byLabel !== undefined) return byLabel;

    if (event.group === 'unknown') {
      return event.loudness > 0 ? LINE_UNCLASSIFIED : LINES_BY_GROUP.unknown;
    }

    return LINES_BY_GROUP[event.group];
  }

  #urgencyFor(input: JudgmentInput): Urgency {
    const base = urgencyForGroup(this.#config, input.event.group);
    let score: number = base;

    // The same sound over and over is more likely to be someone trying to reach you.
    if (input.event.repetitionCount >= 3) score += 1;

    // A sound in the middle of the night is more notable than the same sound at noon.
    if (isQuietHour(input.hour) && base >= 2) score += 1;

    return urgencyFrom(score);
  }
}

function isQuietHour(hour: number): boolean {
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}
