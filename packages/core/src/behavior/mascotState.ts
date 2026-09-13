/**
 * What the mascot can be doing.
 *
 * `sleeping` and `idle` are resting states driven by whether Kiku is listening.
 * Everything else is an *action*: a reaction to one event, held for a while and
 * then released back to `idle`.
 */
export const MASCOT_ACTIONS = [
  'alert',
  'startle',
  'run_to_door',
  'sign',
  'turn_around',
  'missed',
] as const;

export type MascotAction = (typeof MASCOT_ACTIONS)[number];

export const MASCOT_STATES = ['sleeping', 'idle', ...MASCOT_ACTIONS] as const;

export type MascotState = (typeof MASCOT_STATES)[number];

export function isMascotAction(value: unknown): value is MascotAction {
  return (MASCOT_ACTIONS as readonly unknown[]).includes(value);
}

export function isMascotState(value: unknown): value is MascotState {
  return (MASCOT_STATES as readonly unknown[]).includes(value);
}
