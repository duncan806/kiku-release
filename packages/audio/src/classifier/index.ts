import type { AudioFrame, ClassificationResult } from '../types/index.ts';
import { computeRms } from '../types/index.ts';

/**
 * The one interface the rest of Kiku knows about.
 *
 * Implementations may be TensorFlow.js, ONNX Runtime, a native addon, or the
 * mock below. Nothing outside this folder may depend on which.
 *
 * An implementation MUST NOT retain, copy, persist, or transmit `frame.samples`.
 */
export interface AudioClassifier {
  /** Stable identifier, recorded in the event log so results stay attributable. */
  readonly id: string;
  /** Number of labels the model can emit, or 0 when unknown. */
  readonly labelCount: number;
  initialize(): Promise<void>;
  classify(frame: AudioFrame): Promise<ClassificationResult>;
  dispose(): Promise<void>;
}

/**
 * Try a real classifier, fall back to a stand-in if it cannot load.
 *
 * The fallback must be *visible*: Kiku running without recognition looks
 * identical to Kiku running with it, and a deaf user has no way to notice the
 * difference. `degraded` is surfaced all the way to the UI so the app can say
 * so out loud instead of quietly recognising nothing.
 */
export class FallbackAudioClassifier implements AudioClassifier {
  readonly #primary: AudioClassifier;
  readonly #fallback: AudioClassifier;
  #active: AudioClassifier | null = null;
  #degraded = false;
  #reason: string | null = null;

  constructor(primary: AudioClassifier, fallback: AudioClassifier) {
    this.#primary = primary;
    this.#fallback = fallback;
  }

  get id(): string {
    return this.#active?.id ?? this.#primary.id;
  }

  get labelCount(): number {
    return this.#active?.labelCount ?? 0;
  }

  /** True once `initialize()` has settled on the fallback. */
  get degraded(): boolean {
    return this.#degraded;
  }

  /** Why the primary classifier was not used, if it was not. */
  get reason(): string | null {
    return this.#reason;
  }

  async initialize(): Promise<void> {
    if (this.#active !== null) return;

    try {
      await this.#primary.initialize();
      this.#active = this.#primary;
      this.#degraded = false;
      this.#reason = null;
      return;
    } catch (error) {
      this.#reason = error instanceof Error ? error.message : String(error);
      console.warn('[kiku] real classifier unavailable; falling back', error);
    }

    await this.#fallback.initialize();
    this.#active = this.#fallback;
    this.#degraded = true;
  }

  async classify(frame: AudioFrame): Promise<ClassificationResult> {
    const active = this.#active;
    if (active === null) {
      throw new Error('[kiku] FallbackAudioClassifier.classify called before initialize()');
    }
    return active.classify(frame);
  }

  async dispose(): Promise<void> {
    await this.#active?.dispose();
    this.#active = null;
  }
}

/**
 * Development stand-in for a real environmental audio classifier.
 *
 * It does no inference. It reports loudness honestly and emits whatever label
 * has been queued via `script()`, which lets the dev controls exercise the exact
 * same code path that YAMNet will use later.
 */
export class MockAudioClassifier implements AudioClassifier {
  readonly id = 'mock-classifier@0';
  readonly labelCount = 0;

  #initialized = false;
  #queue: string[] = [];

  async initialize(): Promise<void> {
    this.#initialized = true;
  }

  /** Queue a label for the next frame. Used by dev tooling and tests only. */
  script(label: string): void {
    this.#queue.push(label);
  }

  async classify(frame: AudioFrame): Promise<ClassificationResult> {
    if (!this.#initialized) {
      throw new Error('[kiku] MockAudioClassifier.classify called before initialize()');
    }
    if (frame.released) {
      throw new Error('[kiku] classify() received a released AudioFrame');
    }

    // Read the samples here and nowhere else; the frame owner releases it.
    const loudness = frame.rms > 0 ? frame.rms : computeRms(frame.samples);
    const label = this.#queue.shift();

    return {
      timestamp: frame.startedAt,
      loudness,
      classifications: label === undefined ? [] : [{ label, score: 1 }],
      sourceId: this.id,
    };
  }

  async dispose(): Promise<void> {
    this.#initialized = false;
    this.#queue = [];
  }
}

/**
 * A classifier that can report running in a reduced mode.
 *
 * Kept as a narrow structural interface rather than a base class so any future
 * classifier - a quantised model, a remote-disabled one - can opt in without
 * inheriting anything.
 */
export interface DegradableClassifier extends AudioClassifier {
  readonly degraded: boolean;
  readonly reason: string | null;
}

export function isDegradable(classifier: AudioClassifier): classifier is DegradableClassifier {
  return (
    'degraded' in classifier && typeof (classifier as DegradableClassifier).degraded === 'boolean'
  );
}
