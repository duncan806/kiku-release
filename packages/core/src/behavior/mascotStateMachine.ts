import { Emitter, systemClock } from '@kiku/shared';
import type { Clock, Timestamp, Unsubscribe, Urgency } from '@kiku/shared';
import type { MascotCommand } from './mascotCommand.ts';
import type { MascotState } from './mascotState.ts';
import { LINE_MISSED } from '../judgment/lines.ts';

/** How long an unclassified 'something happened' reaction is held. */
const NOTICE_HOLD_MS = 2500;

/** Everything the renderer needs, and nothing it does not. */
export interface MascotSnapshot {
  readonly state: MascotState;
  readonly line: string | null;
  readonly urgency: Urgency | null;
  readonly listening: boolean;
  readonly lastEventId: string | null;
  readonly acknowledged: boolean;
  readonly updatedAt: Timestamp;
}

export interface MascotStateMachineOptions {
  readonly clock?: Clock;
  /** Seconds before an unacknowledged reaction lapses into `missed`. 0 disables. */
  readonly missedAfterSeconds?: number;
}

const INITIAL: MascotSnapshot = {
  state: 'sleeping',
  line: null,
  urgency: null,
  listening: false,
  lastEventId: null,
  acknowledged: true,
  updatedAt: 0,
};

/**
 * The body.
 *
 * Transitions:
 *   microphone off                -> sleeping
 *   microphone on                 -> idle
 *   loud sound, not yet classified-> alert        (via `notice()`)
 *   MascotCommand                 -> its action   (via `apply()`)
 *   hold elapsed, acknowledged    -> idle
 *   hold elapsed, unacknowledged  -> missed, after `missedAfterSeconds`
 *
 * It owns no React state and no DOM. The renderer subscribes to snapshots, which
 * keeps the same machine usable from the Electron app, the web demo, and tests.
 */
export class MascotStateMachine {
  readonly #emitter = new Emitter<MascotSnapshot>();
  readonly #clock: Clock;
  #missedAfterSeconds: number;
  #snapshot: MascotSnapshot = INITIAL;
  #holdHandle: number | null = null;
  #missedHandle: number | null = null;

  constructor(options: MascotStateMachineOptions = {}) {
    this.#clock = options.clock ?? systemClock;
    this.#missedAfterSeconds = options.missedAfterSeconds ?? 0;
  }

  getSnapshot(): MascotSnapshot {
    return this.#snapshot;
  }

  subscribe(listener: (snapshot: MascotSnapshot) => void): Unsubscribe {
    return this.#emitter.subscribe(listener);
  }

  setMissedAfterSeconds(seconds: number): void {
    this.#missedAfterSeconds = seconds;
  }

  /** Microphone (or any source) started listening. */
  wake(): void {
    if (this.#snapshot.listening) return;
    this.#clearTimers();
    this.#set({ ...INITIAL, listening: true, state: 'idle' });
  }

  /** Microphone stopped. Kiku goes back to sleep and forgets the current line. */
  sleep(): void {
    this.#clearTimers();
    this.#set({ ...INITIAL, listening: false, state: 'sleeping' });
  }

  /**
   * Something loud happened but has not been classified yet.
   * Never downgrades an in-flight reaction.
   */
  notice(line: string): void {
    if (!this.#snapshot.listening) return;
    if (this.#snapshot.state !== 'idle') return;

    const eventId = `notice_${this.#clock.now()}`;
    this.#clearTimers();
    this.#set({
      ...this.#snapshot,
      state: 'alert',
      line,
      urgency: 1,
      lastEventId: eventId,
      acknowledged: false,
    });
    this.#holdHandle = this.#clock.setTimeout(() => {
      this.#holdHandle = null;
      this.#onHoldElapsed(eventId);
    }, NOTICE_HOLD_MS);
  }

  apply(command: MascotCommand): void {
    if (!this.#snapshot.listening) return;
    this.#clearTimers();

    this.#set({
      ...this.#snapshot,
      state: command.action,
      line: command.line,
      urgency: command.urgency,
      lastEventId: command.eventId,
      acknowledged: false,
    });

    this.#holdHandle = this.#clock.setTimeout(() => {
      this.#holdHandle = null;
      this.#onHoldElapsed(command.eventId);
    }, command.holdMs);
  }

  /** The user saw it. Clears the bubble and cancels the `missed` timer. */
  acknowledge(): void {
    if (this.#snapshot.acknowledged) return;
    this.#clearTimers();
    this.#set({
      ...this.#snapshot,
      acknowledged: true,
      state: this.#snapshot.listening ? 'idle' : 'sleeping',
      line: null,
      urgency: null,
    });
  }

  /** Back to the resting state without clearing `listening`. */
  reset(): void {
    this.#clearTimers();
    this.#set({
      ...INITIAL,
      listening: this.#snapshot.listening,
      state: this.#snapshot.listening ? 'idle' : 'sleeping',
    });
  }

  dispose(): void {
    this.#clearTimers();
    this.#emitter.clear();
  }

  #onHoldElapsed(eventId: string): void {
    if (this.#snapshot.lastEventId !== eventId) return;

    if (this.#snapshot.acknowledged) {
      this.#toIdle();
      return;
    }

    // A value of 0 means the window has not been measured yet, so `missed` stays
    // off rather than firing at an arbitrary time.
    if (this.#missedAfterSeconds <= 0) {
      this.#toIdle();
      return;
    }

    this.#missedHandle = this.#clock.setTimeout(() => {
      this.#missedHandle = null;
      if (this.#snapshot.lastEventId !== eventId || this.#snapshot.acknowledged) return;
      this.#set({ ...this.#snapshot, state: 'missed', line: LINE_MISSED });
    }, this.#missedAfterSeconds * 1000);
  }

  #toIdle(): void {
    this.#set({
      ...this.#snapshot,
      state: this.#snapshot.listening ? 'idle' : 'sleeping',
      line: null,
      urgency: null,
      acknowledged: true,
    });
  }

  #clearTimers(): void {
    if (this.#holdHandle !== null) this.#clock.clearTimeout(this.#holdHandle);
    if (this.#missedHandle !== null) this.#clock.clearTimeout(this.#missedHandle);
    this.#holdHandle = null;
    this.#missedHandle = null;
  }

  #set(next: Omit<MascotSnapshot, 'updatedAt'>): void {
    this.#snapshot = { ...next, updatedAt: this.#clock.now() };
    this.#emitter.emit(this.#snapshot);
  }
}
