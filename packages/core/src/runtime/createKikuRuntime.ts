import {
  FallbackAudioClassifier,
  MockAudioClassifier,
  MockAudioEmbeddingProvider,
  MicrophoneSoundSource,
  SimulatedSoundSource,
  WebAudioCapture,
  YamnetAudioClassifier,
} from '@kiku/audio';
import type { AudioClassifier, ModelBundleSource, SoundSource } from '@kiku/audio';
import type { BehaviorConfig } from '../config/behaviorConfig.ts';
import { LocalJudgmentEngine } from '../judgment/localJudgmentEngine.ts';
import { InMemoryUserSoundMemory } from '../memory/userSoundMemory.ts';
import { KikuRuntime } from './kikuRuntime.ts';

export interface BrowserRuntimeOptions {
  readonly config: BehaviorConfig;
  /** Set false in the web demo or when running without microphone permission. */
  readonly enableMicrophone?: boolean;
  /**
   * Where the YAMNet bytes come from. In Electron this is the preload bridge;
   * omit it and Kiku runs on the mock classifier and says so.
   */
  readonly modelSource?: ModelBundleSource;
}

export interface BrowserRuntime {
  readonly runtime: KikuRuntime;
  /** Exposed so dev tooling can inject events. Never used by product code. */
  readonly simulated: SimulatedSoundSource;
}

/**
 * Assemble the runtime for a browser-like environment (the Electron renderer and
 * the web demo both qualify).
 *
 * When a `modelSource` is supplied, recognition is real: YAMNet over 521
 * AudioSet classes, with the mock classifier as a visible fallback if the model
 * has not been downloaded. Without one, Kiku hears loudness and recognises
 * nothing - and the UI reports that rather than pretending.
 */
export function createBrowserKikuRuntime(options: BrowserRuntimeOptions): BrowserRuntime {
  const simulated = new SimulatedSoundSource();
  const memory = new InMemoryUserSoundMemory();

  const sources: SoundSource[] = [simulated];
  if (options.enableMicrophone ?? true) {
    sources.push(
      new MicrophoneSoundSource({
        capture: new WebAudioCapture(),
        classifier: createClassifier(options.modelSource, options.config),
        // Only used when the classifier produces no embedding of its own.
        // YAMNet does, so with the real model this never runs.
        embedding: new MockAudioEmbeddingProvider(),
      }),
    );
  }

  const runtime = new KikuRuntime({
    config: options.config,
    sources,
    judgment: new LocalJudgmentEngine(options.config),
    memory,
  });

  return { runtime, simulated };
}

function createClassifier(
  modelSource: ModelBundleSource | undefined,
  config: BehaviorConfig,
): AudioClassifier {
  if (modelSource === undefined) return new MockAudioClassifier();

  return new FallbackAudioClassifier(
    new YamnetAudioClassifier({
      source: modelSource,
      // Needed so the embedding comes from the patch holding the event rather
      // than from a patch of silence.
      ambientLabels: [...config.ignoredLabels],
    }),
    new MockAudioClassifier(),
  );
}
