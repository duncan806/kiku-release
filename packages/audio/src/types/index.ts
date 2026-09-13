import type { Timestamp } from '@kiku/shared';

/**
 * The coarse buckets Kiku reasons about. Individual model labels are mapped onto
 * these by `config/behavior.json`, so swapping the classifier never changes the
 * behaviour layer.
 */
export const SOUND_GROUPS = ['notification', 'alert', 'human', 'animal', 'impact'] as const;

export type SoundGroup = (typeof SOUND_GROUPS)[number] | 'unknown';

export function isSoundGroup(value: unknown): value is SoundGroup {
  return value === 'unknown' || (SOUND_GROUPS as readonly unknown[]).includes(value);
}

/**
 * A short window of mono PCM.
 *
 * PRIVACY CONTRACT - this is the only type in the codebase that holds raw audio:
 *
 *  - It exists in memory for the duration of one inference and is then released.
 *  - It must never be persisted, uploaded, posted over IPC, or logged.
 *  - `toJSON` throws on purpose so that an accidental `JSON.stringify`,
 *    `structuredClone`-style IPC send, or console dump fails loudly in dev
 *    instead of silently leaking a recording.
 *  - After `release()` the sample buffer is zeroed and `samples` is empty.
 *
 * Anything downstream of the classifier takes `ClassificationResult`, which is
 * plain metadata and contains no audio.
 */
export interface AudioFrame {
  readonly sampleRate: number;
  readonly startedAt: Timestamp;
  readonly durationMs: number;
  /** Mono PCM in [-1, 1]. Valid only until `release()` is called. */
  readonly samples: Float32Array;
  /** Root-mean-square amplitude of this frame, 0..1. Safe to keep; it is a scalar. */
  readonly rms: number;
  /** Zero the buffer and mark the frame unusable. Idempotent. */
  release(): void;
  readonly released: boolean;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i] ?? 0;
    sum += value * value;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Wrap a PCM buffer in the privacy-guarded {@link AudioFrame} envelope.
 *
 * The caller hands ownership of `samples` to the frame: do not keep another
 * reference to it, because `release()` zeroes it in place.
 */
export function createAudioFrame(options: {
  samples: Float32Array;
  sampleRate: number;
  startedAt: Timestamp;
}): AudioFrame {
  const { samples, sampleRate, startedAt } = options;
  let buffer: Float32Array = samples;
  let released = false;
  const rms = computeRms(samples);
  const durationMs = (samples.length / sampleRate) * 1000;

  const frame: AudioFrame = {
    sampleRate,
    startedAt,
    durationMs,
    rms,
    get samples(): Float32Array {
      return buffer;
    },
    get released(): boolean {
      return released;
    },
    release(): void {
      if (released) return;
      buffer.fill(0);
      buffer = new Float32Array(0);
      released = true;
    },
  };

  Object.defineProperty(frame, 'toJSON', {
    enumerable: false,
    value: () => {
      throw new Error(
        '[kiku] AudioFrame must never be serialised. Raw audio does not leave memory. ' +
          'Pass the ClassificationResult metadata instead.',
      );
    },
  });

  return frame;
}

/** One model label with its score. Metadata only. */
export interface Classification {
  readonly label: string;
  /** 0..1 */
  readonly score: number;
}

/**
 * What the hearing layer produces. This is the widest type that is allowed to
 * cross a module boundary, and it contains no audio.
 */
export interface ClassificationResult {
  readonly timestamp: Timestamp;
  /** RMS loudness of the frame, 0..1. */
  readonly loudness: number;
  /** Sorted by score, descending. May be empty when nothing was recognised. */
  readonly classifications: readonly Classification[];
  /**
   * Optional embedding used for matching user-taught sounds.
   * It is a fixed-size feature vector, not audio, and is never written to the
   * event log nor sent to an LLM.
   */
  readonly embedding?: Float32Array;
  readonly sourceId: string;
}
