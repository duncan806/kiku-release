import type { Unsubscribe } from './primitives.ts';

/**
 * Minimal synchronous event emitter.
 *
 * A listener that throws must not prevent the other listeners from running, and
 * must not take the audio pipeline down with it.
 */
export class Emitter<T> {
  readonly #listeners = new Set<(value: T) => void>();

  subscribe(listener: (value: T) => void): Unsubscribe {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  emit(value: T): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(value);
      } catch (error) {
        console.error('[kiku] listener threw', error);
      }
    }
  }

  clear(): void {
    this.#listeners.clear();
  }

  get size(): number {
    return this.#listeners.size;
  }
}
