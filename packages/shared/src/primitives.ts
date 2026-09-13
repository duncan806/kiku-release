/** Milliseconds since the Unix epoch. */
export type Timestamp = number;

/**
 * How much attention an event deserves.
 * 1 = ambient / nice to know, 2 = someone probably wants you, 3 = react now.
 *
 * Urgency 3 never means "this is an emergency service". Kiku is not a safety
 * device and must not present itself as one.
 */
export type Urgency = 1 | 2 | 3;

/** Returned by every subscribe-style API. Calling it twice must be safe. */
export type Unsubscribe = () => void;

/** Injectable clock so behaviour timing is testable without real timers. */
export interface Clock {
  now(): Timestamp;
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  // Browser and Node disagree on the return type of setTimeout; the numeric
  // handle is the only part we rely on, so normalise it here once.
  setTimeout: (handler, ms) => setTimeout(handler, ms) as unknown as number,
  clearTimeout: (handle) => {
    clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
  },
};

/** Clamp an arbitrary number into the {@link Urgency} range. */
export function urgencyFrom(value: number): Urgency {
  if (value >= 3) return 3;
  if (value <= 1) return 1;
  return 2;
}
