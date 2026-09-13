import type { ClassificationResult, SoundSourceKind } from '@kiku/audio';
import type { Clock } from '@kiku/shared';
import { createId, systemClock } from '@kiku/shared';
import type { BehaviorConfig } from '../config/behaviorConfig.ts';
import { groupForLabel, isIgnoredLabel } from '../config/behaviorConfig.ts';
import type { UserSoundMemory } from '../memory/userSoundMemory.ts';
import type { SoundEvent } from './soundEvent.ts';

export interface EventPipelineOptions {
  readonly config: BehaviorConfig;
  readonly memory?: UserSoundMemory;
  readonly clock?: Clock;
  /** How many recent events to keep for judgment context. */
  readonly historySize?: number;
}

export type PipelineRejection =
  | 'below-loudness-threshold'
  | 'below-score-threshold'
  | 'no-classification'
  /** Everything the model reported describes the room, not an event. */
  | 'ambient-only'
  | 'desensitized';

export type PipelineOutcome =
  | { readonly kind: 'event'; readonly event: SoundEvent }
  | { readonly kind: 'rejected'; readonly reason: PipelineRejection; readonly label: string };

interface HistoryEntry {
  readonly label: string;
  readonly timestamp: number;
}

/**
 * ClassificationResult -> SoundEvent.
 *
 * This is where thresholds, grouping, repetition counting and user-taught
 * matching are applied - once, for every source. A dev button and a real model
 * both arrive here, which is why the simulated path is a faithful rehearsal
 * rather than a shortcut.
 */
export class EventPipeline {
  #config: BehaviorConfig;
  readonly #memory: UserSoundMemory | undefined;
  readonly #clock: Clock;
  readonly #historySize: number;
  #history: HistoryEntry[] = [];
  #recentEvents: SoundEvent[] = [];

  constructor(options: EventPipelineOptions) {
    this.#config = options.config;
    this.#memory = options.memory;
    this.#clock = options.clock ?? systemClock;
    this.#historySize = options.historySize ?? 20;
  }

  get config(): BehaviorConfig {
    return this.#config;
  }

  setConfig(config: BehaviorConfig): void {
    this.#config = config;
  }

  get recentEvents(): readonly SoundEvent[] {
    return this.#recentEvents;
  }

  async process(result: ClassificationResult, source: SoundSourceKind): Promise<PipelineOutcome> {
    const { thresholds, windowsSeconds } = this.#config;

    if (result.classifications.length === 0) {
      return { kind: 'rejected', reason: 'no-classification', label: '' };
    }

    const top = this.#bestEventLabel(result);
    if (top === undefined) {
      return {
        kind: 'rejected',
        reason: 'ambient-only',
        label: result.classifications[0]?.label ?? '',
      };
    }

    // A threshold of 0 means "not measured yet", so it must not filter anything.
    if (thresholds.loudnessRms > 0 && result.loudness < thresholds.loudnessRms) {
      return { kind: 'rejected', reason: 'below-loudness-threshold', label: top.label };
    }
    if (thresholds.classScore > 0 && top.score < thresholds.classScore) {
      return { kind: 'rejected', reason: 'below-score-threshold', label: top.label };
    }

    const now = this.#clock.now();
    const repetitionCount = this.#countRepetitions(top.label, now, windowsSeconds.desensitize);

    if (windowsSeconds.desensitize > 0 && repetitionCount > 1) {
      this.#remember(top.label, now);
      return { kind: 'rejected', reason: 'desensitized', label: top.label };
    }

    const taught =
      result.embedding !== undefined && this.#memory !== undefined
        ? await this.#memory.match(result.embedding, thresholds.nnCosine)
        : null;

    const event: SoundEvent = {
      id: createId('evt'),
      timestamp: result.timestamp,
      label: top.label,
      group: taught?.sound.group ?? groupForLabel(this.#config, top.label),
      confidence: top.score,
      loudness: result.loudness,
      source,
      repetitionCount,
      ...(taught === null
        ? {}
        : {
            taught: { id: taught.sound.id, name: taught.sound.name, similarity: taught.similarity },
          }),
    };

    // The embedding stops here. It is used for matching and then goes out of
    // scope with the ClassificationResult; it is never attached to the event.
    this.#remember(top.label, now);
    this.#recentEvents = [...this.#recentEvents, event].slice(-this.#historySize);

    return { kind: 'event', event };
  }

  reset(): void {
    this.#history = [];
    this.#recentEvents = [];
  }

  /**
   * Pick the label that represents an actual event, or nothing.
   *
   * A 521-class model always returns a ranked list, so "the room is quiet" comes
   * back as `Silence: 1.00` rather than as no answer at all. Ambience is
   * therefore skipped and the best remaining label wins.
   *
   * An earlier version refused to look past an ambient top-1 at all, on the
   * theory that the model's own best guess should be trusted. Calibration
   * disproved it: 42% of clips containing a real Kiku-relevant sound have an
   * ambient top-1 - a one-second bark inside a five-second window scores
   * `Silence: 1.00` against `Dog: 0.59` - and 31% have the correct group ranked
   * directly underneath. That rule was throwing away nearly a third of the
   * events this app exists to catch.
   *
   * What stops the runner-up being noise is `thresholds.class_score`, applied
   * uniformly by the caller. See docs/calibration.md.
   */
  #bestEventLabel(
    result: ClassificationResult,
  ): ClassificationResult['classifications'][number] | undefined {
    return result.classifications.find(
      (candidate) => !isIgnoredLabel(this.#config, candidate.label),
    );
  }

  #countRepetitions(label: string, now: number, desensitizeSeconds: number): number {
    if (desensitizeSeconds <= 0) return 1;
    const cutoff = now - desensitizeSeconds * 1000;
    return (
      this.#history.filter((entry) => entry.label === label && entry.timestamp >= cutoff).length + 1
    );
  }

  #remember(label: string, timestamp: number): void {
    this.#history = [...this.#history, { label, timestamp }].slice(-this.#historySize * 2);
  }
}
