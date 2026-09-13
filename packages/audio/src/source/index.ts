import { Emitter } from '@kiku/shared';
import type { Unsubscribe } from '@kiku/shared';
import type { AudioFrame, ClassificationResult } from '../types/index.ts';
import type { AudioClassifier } from '../classifier/index.ts';
import { isDegradable } from '../classifier/index.ts';
import type { AudioEmbeddingProvider } from '../embedding/index.ts';
import type { AudioCapture } from '../capture/index.ts';

export type SoundSourceKind = 'microphone' | 'simulated';

/**
 * What a source can honestly say about itself.
 *
 * `degraded` exists because a mascot that recognises nothing looks exactly like
 * a mascot that recognises everything and has heard nothing. Someone relying on
 * Kiku must be told which one they are looking at.
 */
export interface SoundSourceStatus {
  readonly classifierId: string;
  readonly labelCount: number;
  readonly degraded: boolean;
  readonly reason: string | null;
}

/**
 * The seam between hearing and everything else.
 *
 * Whatever produces `ClassificationResult` - a real model behind a microphone, a
 * dev button, a replayed test fixture - plugs in here. Swapping the dev source
 * for real inference must require no change downstream.
 */
export interface SoundSource {
  readonly id: string;
  readonly kind: SoundSourceKind;
  readonly listening: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  onResult(listener: (result: ClassificationResult) => void): Unsubscribe;
  onError(listener: (error: Error) => void): Unsubscribe;
  /** Null when the source does no recognition of its own. */
  getStatus(): SoundSourceStatus | null;
}

export interface SimulatedEmission {
  readonly label: string;
  /** 0..1, defaults to 0.9. */
  readonly score?: number;
  /** 0..1, defaults to 0.5. */
  readonly loudness?: number;
  /**
   * Overrides the wall clock. Judgment reads the hour off this, so tests and
   * replayed fixtures must set it to stay deterministic.
   */
  readonly timestamp?: number;
}

/**
 * Emits classification results on demand instead of from a microphone.
 *
 * This is what the dev controls drive. It is intentionally NOT a shortcut into
 * React state: its output travels the full pipeline exactly like real inference.
 */
export class SimulatedSoundSource implements SoundSource {
  readonly id = 'simulated-source@0';
  readonly kind = 'simulated' as const;

  readonly #results = new Emitter<ClassificationResult>();
  readonly #errors = new Emitter<Error>();
  #listening = false;

  get listening(): boolean {
    return this.#listening;
  }

  async start(): Promise<void> {
    this.#listening = true;
  }

  async stop(): Promise<void> {
    this.#listening = false;
  }

  emit(emission: SimulatedEmission): void {
    this.#results.emit({
      timestamp: emission.timestamp ?? Date.now(),
      loudness: emission.loudness ?? 0.5,
      classifications: [{ label: emission.label, score: emission.score ?? 0.9 }],
      sourceId: this.id,
    });
  }

  /**
   * A sound that was heard but not recognised - what the microphone path
   * produces whenever the classifier returns nothing.
   */
  emitUnclassified(options: { loudness: number; timestamp?: number }): void {
    this.#results.emit({
      timestamp: options.timestamp ?? Date.now(),
      loudness: options.loudness,
      classifications: [],
      sourceId: this.id,
    });
  }

  onResult(listener: (result: ClassificationResult) => void): Unsubscribe {
    return this.#results.subscribe(listener);
  }

  onError(listener: (error: Error) => void): Unsubscribe {
    return this.#errors.subscribe(listener);
  }

  getStatus(): SoundSourceStatus | null {
    return null;
  }
}

export interface MicrophoneSoundSourceOptions {
  readonly capture: AudioCapture;
  readonly classifier: AudioClassifier;
  readonly embedding?: AudioEmbeddingProvider;
}

/**
 * Capture -> classifier (-> embedding) -> ClassificationResult.
 *
 * Every frame is released in a `finally` block, including on inference failure,
 * so a thrown classifier cannot leave PCM alive in memory.
 */
export class MicrophoneSoundSource implements SoundSource {
  readonly id = 'microphone-source@0';
  readonly kind = 'microphone' as const;

  readonly #results = new Emitter<ClassificationResult>();
  readonly #errors = new Emitter<Error>();
  readonly #capture: AudioCapture;
  readonly #classifier: AudioClassifier;
  readonly #embedding: AudioEmbeddingProvider | undefined;

  #unsubscribe: Unsubscribe | null = null;
  #unsubscribeErrors: Unsubscribe | null = null;
  #listening = false;
  /** One inference at a time; frames that arrive during inference are dropped. */
  #busy = false;
  /**
   * Lifecycle operations are serialised.
   *
   * `start()` and `stop()` both await several things (permission prompts, model
   * loading, context teardown), so overlapping calls used to interleave: a stop
   * could dispose the classifier after a concurrent start had already begun
   * capturing, leaving frames arriving at a disposed model. Toggling the
   * microphone quickly - or React StrictMode's double-invoked effects - hit this
   * reliably.
   */
  #queue: Promise<void> = Promise.resolve();

  constructor(options: MicrophoneSoundSourceOptions) {
    this.#capture = options.capture;
    this.#classifier = options.classifier;
    this.#embedding = options.embedding;
  }

  get listening(): boolean {
    return this.#listening;
  }

  start(): Promise<void> {
    return this.#enqueue(() => this.#start());
  }

  stop(): Promise<void> {
    return this.#enqueue(() => this.#stop());
  }

  #enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.#queue.then(task, task);
    // Keep the chain resolvable so one failure cannot wedge every later call,
    // while still surfacing the error to whoever asked for this operation.
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #start(): Promise<void> {
    if (this.#listening) return;

    await this.#classifier.initialize();
    await this.#embedding?.initialize();

    this.#unsubscribe = this.#capture.onFrame((frame) => {
      void this.#handleFrame(frame);
    });
    this.#unsubscribeErrors = this.#capture.onError((error) => {
      this.#errors.emit(error);
    });

    try {
      await this.#capture.start();
    } catch (error) {
      await this.#stop();
      throw error;
    }
    this.#listening = true;
  }

  async #stop(): Promise<void> {
    this.#listening = false;
    this.#unsubscribe?.();
    this.#unsubscribeErrors?.();
    this.#unsubscribe = null;
    this.#unsubscribeErrors = null;
    await this.#capture.stop();
    await this.#classifier.dispose();
    await this.#embedding?.dispose();
  }

  onResult(listener: (result: ClassificationResult) => void): Unsubscribe {
    return this.#results.subscribe(listener);
  }

  onError(listener: (error: Error) => void): Unsubscribe {
    return this.#errors.subscribe(listener);
  }

  getStatus(): SoundSourceStatus {
    const classifier = this.#classifier;
    return {
      classifierId: classifier.id,
      labelCount: classifier.labelCount,
      degraded: isDegradable(classifier) ? classifier.degraded : false,
      reason: isDegradable(classifier) ? classifier.reason : null,
    };
  }

  async #handleFrame(frame: AudioFrame): Promise<void> {
    if (this.#busy) {
      frame.release();
      return;
    }
    this.#busy = true;
    try {
      const result = await this.#classifier.classify(frame);

      // A real classifier usually produces the embedding as a second output of
      // the same forward pass (YAMNet does), so only run a separate provider
      // when the classifier did not supply one. Running the model twice per
      // frame would double the cost for an identical vector.
      const embedding =
        result.embedding ?? (this.#embedding ? await this.#embedding.embed(frame) : undefined);

      this.#results.emit(embedding === undefined ? result : { ...result, embedding });
    } catch (error) {
      this.#errors.emit(error instanceof Error ? error : new Error(String(error)));
    } finally {
      // Non-negotiable: the frame dies here, on every path.
      frame.release();
      this.#busy = false;
    }
  }
}
