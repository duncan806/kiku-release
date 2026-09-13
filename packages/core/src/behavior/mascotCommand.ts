import type { Timestamp, Urgency } from '@kiku/shared';
import type { Judgment } from '../judgment/judgment.ts';
import type { SoundEvent } from '../events/soundEvent.ts';
import type { MascotAction } from './mascotState.ts';

/** A judgment addressed to the body layer. Metadata and generated copy only. */
export interface MascotCommand {
  readonly eventId: string;
  readonly timestamp: Timestamp;
  readonly action: MascotAction;
  readonly line: string;
  readonly urgency: Urgency;
  /** How long to hold the action before returning to idle. */
  readonly holdMs: number;
}

/** Hold times per urgency. Presentation timing, not a detection threshold. */
const HOLD_MS_BY_URGENCY: Readonly<Record<Urgency, number>> = {
  1: 3500,
  2: 5000,
  3: 7000,
};

export function toMascotCommand(event: SoundEvent, judgment: Judgment): MascotCommand {
  return {
    eventId: event.id,
    timestamp: event.timestamp,
    action: judgment.action,
    line: judgment.line,
    urgency: judgment.urgency,
    holdMs: HOLD_MS_BY_URGENCY[judgment.urgency],
  };
}
