import type { Timestamp } from '@kiku/shared';

/**
 * Holds the last few event embeddings just long enough for the user to answer
 * "what was that?".
 *
 * When Kiku asks about a sound, the audio is already gone - released
 * milliseconds after inference. The embedding is what remains, and naming a
 * sound means attaching a label to that vector. So something has to hold it
 * between the question and the answer.
 *
 * This is a best-effort buffer only. The embedding behind a question that is
 * actually on screen is pinned separately by `KikuRuntime`, because real
 * inference fills this buffer faster than anyone can read a question.
 *
 * PRIVACY: an embedding is a fixed-size feature vector, not audio, and cannot be
 * played back. Even so this buffer is deliberately small and short-lived:
 * bounded entry count, a TTL, and cleared whenever Kiku stops or resets. It is
 * never written to disk and never leaves the process.
 */
export class RecentEmbeddings {
  readonly #entries = new Map<string, { embedding: Float32Array; storedAt: Timestamp }>();
  readonly #capacity: number;
  readonly #ttlMs: number;

  constructor(options: { capacity?: number; ttlMs?: number } = {}) {
    this.#capacity = Math.max(1, options.capacity ?? 32);
    this.#ttlMs = Math.max(1000, options.ttlMs ?? 120_000);
  }

  remember(eventId: string, embedding: Float32Array, now: Timestamp): void {
    this.#evictExpired(now);

    // Copy: the caller's buffer belongs to a ClassificationResult that is about
    // to go out of scope, and may be a view onto a larger array.
    this.#entries.set(eventId, { embedding: Float32Array.from(embedding), storedAt: now });

    while (this.#entries.size > this.#capacity) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      this.#entries.delete(oldest.value);
    }
  }

  get(eventId: string, now: Timestamp): Float32Array | undefined {
    this.#evictExpired(now);
    return this.#entries.get(eventId)?.embedding;
  }

  has(eventId: string, now: Timestamp): boolean {
    return this.get(eventId, now) !== undefined;
  }

  forget(eventId: string): void {
    this.#entries.delete(eventId);
  }

  clear(): void {
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }

  #evictExpired(now: Timestamp): void {
    for (const [id, entry] of this.#entries) {
      if (now - entry.storedAt > this.#ttlMs) this.#entries.delete(id);
    }
  }
}
