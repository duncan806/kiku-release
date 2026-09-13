import type { SoundGroup } from '@kiku/audio';
import { cosineSimilarity } from '@kiku/audio';
import type { Timestamp } from '@kiku/shared';
import { createId } from '@kiku/shared';

/**
 * A sound the user taught Kiku ("this is our doorbell").
 *
 * PRIVACY CONTRACT: teaching is audio -> embedding -> discard the audio. The
 * recording is never stored, so `embedding` is all that remains and it cannot be
 * played back. `dimensions` is kept so a future embedding-model change can
 * invalidate old vectors instead of silently comparing incompatible ones.
 */
export interface TaughtSound {
  readonly id: string;
  readonly name: string;
  readonly group: SoundGroup;
  readonly createdAt: Timestamp;
  /** Which embedding model produced the vector. */
  readonly providerId: string;
  readonly dimensions: number;
  readonly embedding: readonly number[];
  /** How many examples were averaged into this vector. */
  readonly sampleCount: number;
}

/** Everything about a taught sound except the vector. Safe for UI and logs. */
export type TaughtSoundSummary = Omit<TaughtSound, 'embedding'>;

export interface TaughtSoundMatch {
  readonly sound: TaughtSoundSummary;
  /** Cosine similarity, 0..1 after clamping. */
  readonly similarity: number;
}

export interface RememberInput {
  readonly name: string;
  readonly group: SoundGroup;
  readonly providerId: string;
  readonly embedding: Float32Array;
}

/**
 * Nearest-neighbour store for user-taught sounds.
 *
 * PLACEHOLDER: the interface is the deliverable for now. The teaching UI, the
 * multi-example averaging, and persistence are all future work - but they will
 * fit behind this interface without changing anything upstream.
 */
export interface UserSoundMemory {
  list(): Promise<readonly TaughtSoundSummary[]>;
  remember(input: RememberInput): Promise<TaughtSoundSummary>;
  forget(id: string): Promise<void>;
  /**
   * Best match above `minCosine`, or null. A `minCosine` of 0 means the
   * threshold has not been measured yet, and matching is therefore disabled
   * rather than accepting everything.
   */
  match(embedding: Float32Array, minCosine: number): Promise<TaughtSoundMatch | null>;
  clear(): Promise<void>;
}

/** In-memory implementation. Nothing survives a restart yet, and that is fine. */
export class InMemoryUserSoundMemory implements UserSoundMemory {
  readonly #sounds = new Map<string, TaughtSound>();

  async list(): Promise<readonly TaughtSoundSummary[]> {
    return [...this.#sounds.values()].map(toSummary);
  }

  async remember(input: RememberInput): Promise<TaughtSoundSummary> {
    const sound: TaughtSound = {
      id: createId('taught'),
      name: input.name,
      group: input.group,
      createdAt: Date.now(),
      providerId: input.providerId,
      dimensions: input.embedding.length,
      // Copy out of the Float32Array so the caller's buffer can be released.
      embedding: Array.from(input.embedding),
      sampleCount: 1,
    };
    this.#sounds.set(sound.id, sound);
    return toSummary(sound);
  }

  async forget(id: string): Promise<void> {
    this.#sounds.delete(id);
  }

  async match(embedding: Float32Array, minCosine: number): Promise<TaughtSoundMatch | null> {
    if (minCosine <= 0) return null;

    let best: TaughtSoundMatch | null = null;
    for (const sound of this.#sounds.values()) {
      if (sound.dimensions !== embedding.length) continue;
      const similarity = cosineSimilarity(embedding, sound.embedding);
      if (similarity < minCosine) continue;
      if (best === null || similarity > best.similarity) {
        best = { sound: toSummary(sound), similarity };
      }
    }
    return best;
  }

  async clear(): Promise<void> {
    this.#sounds.clear();
  }
}

function toSummary(sound: TaughtSound): TaughtSoundSummary {
  const { embedding: _embedding, ...summary } = sound;
  return summary;
}
