import type { SoundGroup } from '@kiku/audio';
import type { Timestamp } from '@kiku/shared';
import type { SoundSourceKind } from '@kiku/audio';

/**
 * A normalised, grouped, de-duplicated hearing event.
 *
 * This is the currency of the whole application above the audio layer, and it is
 * metadata only. It deliberately carries no embedding and no samples: the memory
 * layer consumes embeddings inside the pipeline and drops them before the event
 * is published, so nothing downstream (log, judgment, LLM adapter, renderer) can
 * reach anything that resembles a recording.
 *
 * It also carries no direction or distance. A single microphone cannot know
 * either, and guessing would be a lie told to someone who is relying on it.
 */
export interface SoundEvent {
  readonly id: string;
  readonly timestamp: Timestamp;
  /** The winning model label, e.g. "Doorbell". */
  readonly label: string;
  readonly group: SoundGroup;
  /** 0..1 classifier score. */
  readonly confidence: number;
  /** 0..1 RMS loudness. */
  readonly loudness: number;
  readonly source: SoundSourceKind;
  /** How many times this label has fired inside the desensitise window. */
  readonly repetitionCount: number;
  /** Set when the sound matched something the user taught Kiku. */
  readonly taught?: TaughtMatchSummary;
}

export interface TaughtMatchSummary {
  readonly id: string;
  readonly name: string;
  /** Cosine similarity of the match, 0..1. */
  readonly similarity: number;
}
