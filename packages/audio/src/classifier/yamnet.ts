// Type-only, so TensorFlow.js is still absent from the bundle until the
// dynamic imports in initialize() run.
import type * as tfTypes from '@tensorflow/tfjs-core';
import type { AudioFrame, Classification, ClassificationResult } from '../types/index.ts';
import type { AudioClassifier } from './index.ts';

/**
 * YAMNet expects 16 kHz mono float32 in [-1, 1], and needs at least 0.975 s
 * (15600 samples) to produce a single patch. Anything shorter yields zero
 * patches and no prediction at all.
 */
export const YAMNET_SAMPLE_RATE = 16000;
const YAMNET_MIN_SAMPLES = 15600;

/**
 * The model as bytes, already assembled.
 *
 * Kiku never fetches a model at runtime: the renderer's production CSP is
 * `connect-src 'none'`, and keeping it that way is worth more than the
 * convenience of `loadGraphModel(url)`. The Electron main process reads the
 * vendored files from disk and hands them over IPC, and this is what arrives.
 */
export interface ModelBundle {
  /** The `modelTopology` field of model.json. */
  readonly modelTopology: unknown;
  /** Flattened `weightsManifest[*].weights`, in shard order. */
  readonly weightSpecs: readonly unknown[];
  /** Every weight shard concatenated, in the order the manifest lists them. */
  readonly weightData: ArrayBuffer;
  /** Raw `yamnet_class_map.csv` - index, MID, display name. */
  readonly classMapCsv: string;
}

export interface ModelBundleSource {
  readonly id: string;
  /** Resolves to null when the model has not been downloaded. */
  load(): Promise<ModelBundle | null>;
}

/**
 * Thrown when the model files are absent. Callers are expected to fall back to
 * {@link MockAudioClassifier} and tell the user that recognition is off, rather
 * than leaving Kiku looking like it is listening when it cannot recognise
 * anything.
 */
export class ModelUnavailableError extends Error {
  constructor(sourceId: string) {
    super(
      `[kiku] the ${sourceId} model is not available. Run \`pnpm fetch:model\` to download YAMNet.`,
    );
    this.name = 'ModelUnavailableError';
  }
}

export interface YamnetOptions {
  readonly source: ModelBundleSource;
  /** How many labels to report per frame. */
  readonly topK?: number;
  /**
   * Scores below this are dropped before they reach the pipeline. This is a
   * numerical noise floor, not a detection threshold - the real one lives in
   * `config/behavior.json` as `thresholds.class_score`.
   */
  readonly minScore?: number;
  /**
   * Labels that describe the room rather than an event, from
   * `config/behavior.json`.
   *
   * Used only to choose which patch the embedding comes from. Without it a
   * mostly-silent clip picks its *silent* patch as the salient one - `Silence`
   * scores 1.00 where the actual bark scores 0.59 - and Kiku stores the
   * embedding of silence. Every such vector then looks like every other, which
   * makes taught-sound matching fire on quiet rooms.
   */
  readonly ambientLabels?: readonly string[];
}

/** Minimal structural types for the bits of TensorFlow.js this file touches. */
interface TfTensor {
  readonly shape: number[];
  data(): Promise<Float32Array | Int32Array | Uint8Array>;
  dispose(): void;
}
interface TfGraphModel {
  execute(inputs: Record<string, TfTensor>, outputs: string[]): TfTensor[];
  dispose(): void;
}

/**
 * Real environmental sound recognition, backed by YAMNet (AudioSet, 521 classes).
 *
 * The model runs entirely in the renderer process. Audio goes in as an
 * `AudioFrame` and is released by the caller immediately afterwards; what comes
 * out is labels, scores and a 1024-d embedding - all metadata, none of it
 * reversible into sound.
 *
 * TensorFlow.js is imported dynamically so that hosts which never construct this
 * class (the web demo, tests) do not pay for it in their bundle.
 */
export class YamnetAudioClassifier implements AudioClassifier {
  readonly id = 'yamnet@1';

  readonly #source: ModelBundleSource;
  readonly #topK: number;
  readonly #minScore: number;
  readonly #ambientLabels: ReadonlySet<string>;
  /** Resolved once in initialize(), so patch selection is an integer lookup. */
  readonly #ambientIndices = new Set<number>();

  #tf: typeof tfTypes | null = null;
  #model: TfGraphModel | null = null;
  #labels: string[] = [];
  #backend = 'unknown';

  constructor(options: YamnetOptions) {
    this.#source = options.source;
    this.#topK = options.topK ?? 5;
    this.#minScore = options.minScore ?? 0.01;
    this.#ambientLabels = new Set(
      (options.ambientLabels ?? []).map((label) => label.trim().toLowerCase()),
    );
  }

  get labelCount(): number {
    return this.#labels.length;
  }

  /** Which TF.js backend actually got used, for the dev HUD. */
  get backend(): string {
    return this.#backend;
  }

  async initialize(): Promise<void> {
    if (this.#model !== null) return;

    const bundle = await this.#source.load();
    if (bundle === null) throw new ModelUnavailableError(this.#source.id);

    const [tf, converter] = await Promise.all([
      import('@tensorflow/tfjs-core'),
      import('@tensorflow/tfjs-converter'),
      // Registering a backend is a side effect, so both are imported for that
      // alone. WebGL is tried first and CPU is the fallback.
      import('@tensorflow/tfjs-backend-webgl'),
      import('@tensorflow/tfjs-backend-cpu'),
    ]);

    if (!(await tf.setBackend('webgl'))) {
      await tf.setBackend('cpu');
    }
    await tf.ready();
    this.#backend = tf.getBackend();
    this.#tf = tf;

    this.#labels = parseClassMap(bundle.classMapCsv);
    if (this.#labels.length === 0) {
      throw new Error('[kiku] the YAMNet class map is empty or malformed');
    }

    this.#ambientIndices.clear();
    this.#labels.forEach((label, index) => {
      if (labelAliasesOf(label).some((alias) => this.#ambientLabels.has(alias))) {
        this.#ambientIndices.add(index);
      }
    });

    this.#model = (await converter.loadGraphModel(
      tf.io.fromMemory({
        modelTopology: bundle.modelTopology as object,
        // The specs come straight out of model.json's weightsManifest; the
        // loader validates them against the byte length it is given.
        weightSpecs: bundle.weightSpecs as tfTypes.io.WeightsManifestEntry[],
        weightData: bundle.weightData,
      }),
    )) as unknown as TfGraphModel;
  }

  async classify(frame: AudioFrame): Promise<ClassificationResult> {
    const tf = this.#tf;
    const model = this.#model;
    if (tf === null || model === null) {
      throw new Error('[kiku] YamnetAudioClassifier.classify called before initialize()');
    }
    if (frame.released) {
      throw new Error('[kiku] classify() received a released AudioFrame');
    }

    const waveform = toYamnetWaveform(frame);
    const input = tf.tensor1d(waveform) as unknown as TfTensor;

    let scores: TfTensor | undefined;
    let embeddings: TfTensor | undefined;
    try {
      // Bind outputs by NAME. `model.outputs` reports them as
      // [Identity_2, Identity_1, Identity] - the spectrogram first - so
      // positional destructuring would silently read the wrong tensor.
      [scores, embeddings] = model.execute({ waveform: input }, ['Identity', 'Identity_1']) as [
        TfTensor,
        TfTensor,
      ];

      const scoreData = (await scores.data()) as Float32Array;
      const embeddingData = (await embeddings.data()) as Float32Array;

      const patchCount = scores.shape[0] ?? 1;
      const classCount = scores.shape[1] ?? this.#labels.length;
      const embeddingSize = embeddings.shape[1] ?? 1024;

      return {
        timestamp: frame.startedAt,
        loudness: frame.rms,
        classifications: this.#topClassifications(scoreData, patchCount, classCount),
        embedding: selectEmbedding(
          scoreData,
          embeddingData,
          patchCount,
          classCount,
          embeddingSize,
          this.#ambientIndices,
        ),
        sourceId: this.id,
      };
    } finally {
      input.dispose();
      scores?.dispose();
      embeddings?.dispose();
    }
  }

  async dispose(): Promise<void> {
    this.#model?.dispose();
    this.#model = null;
    this.#tf = null;
    this.#labels = [];
  }

  /**
   * Collapse the per-patch scores to one ranking.
   *
   * Max rather than mean across patches: a doorbell occupying half the window
   * should not be averaged away by the silence around it.
   */
  #topClassifications(
    scoreData: Float32Array,
    patchCount: number,
    classCount: number,
  ): Classification[] {
    const best = new Float32Array(classCount);
    for (let patch = 0; patch < patchCount; patch += 1) {
      const offset = patch * classCount;
      for (let index = 0; index < classCount; index += 1) {
        const value = scoreData[offset + index] ?? 0;
        if (value > (best[index] ?? 0)) best[index] = value;
      }
    }

    const ranked: Classification[] = [];
    for (let index = 0; index < classCount; index += 1) {
      const score = best[index] ?? 0;
      if (score < this.#minScore) continue;
      ranked.push({ label: this.#labels[index] ?? `class_${index}`, score });
    }

    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, this.#topK);
  }
}

/**
 * `index,mid,display_name` with the display name sometimes quoted because it
 * contains commas ("Smoke detector, smoke alarm").
 */
export function parseClassMap(csv: string): string[] {
  const labels: string[] = [];
  const lines = csv.trim().split(/\r?\n/);

  for (const line of lines.slice(1)) {
    const match = /^(\d+),([^,]+),(.*)$/.exec(line);
    if (match === null) continue;
    const raw = match[3] ?? '';
    labels.push(raw.replace(/^"(.*)"$/, '$1').trim());
  }

  return labels;
}

/**
 * Take the embedding of the patch containing the loudest *event*, rather than
 * averaging every patch. An average across a doorbell plus surrounding silence
 * is a vector that describes neither.
 *
 * "Most salient" has to ignore ambience, and measurement is what proved it: in a
 * five-second clip holding a one-second bark, `Silence` scores 1.00 on the four
 * quiet patches while `Dog` reaches only 0.59 on the loud one. Ranking patches
 * by raw peak therefore picks a *silent* patch and stores the embedding of
 * nothing - and since every silent patch embeds almost identically, taught-sound
 * matching then fires on any quiet room. Calibration measured cosine ~1.0
 * between unrelated clips before this was fixed.
 */
function selectEmbedding(
  scoreData: Float32Array,
  embeddingData: Float32Array,
  patchCount: number,
  classCount: number,
  embeddingSize: number,
  ambientIndices: ReadonlySet<number>,
): Float32Array {
  let bestPatch = 0;
  let bestScore = -1;

  for (let patch = 0; patch < patchCount; patch += 1) {
    const offset = patch * classCount;
    let peak = 0;
    for (let index = 0; index < classCount; index += 1) {
      if (ambientIndices.has(index)) continue;
      const value = scoreData[offset + index] ?? 0;
      if (value > peak) peak = value;
    }
    if (peak > bestScore) {
      bestScore = peak;
      bestPatch = patch;
    }
  }

  const start = bestPatch * embeddingSize;
  return embeddingData.slice(start, start + embeddingSize);
}

/** Local copy of the alias split, so the classifier stays independent of core. */
function labelAliasesOf(label: string): string[] {
  const full = label.trim().toLowerCase();
  return [full, ...full.split(',').map((part) => part.trim())].filter((a) => a.length > 0);
}

/**
 * Get the frame into the shape YAMNet insists on: 16 kHz, and long enough to
 * make at least one patch.
 */
function toYamnetWaveform(frame: AudioFrame): Float32Array {
  const resampled =
    frame.sampleRate === YAMNET_SAMPLE_RATE
      ? frame.samples
      : resampleLinear(frame.samples, frame.sampleRate, YAMNET_SAMPLE_RATE);

  if (resampled.length >= YAMNET_MIN_SAMPLES) return resampled;

  // Zero-pad rather than refuse. A short frame is a capture configuration
  // problem, and silently returning nothing would be harder to notice.
  const padded = new Float32Array(YAMNET_MIN_SAMPLES);
  padded.set(resampled);
  return padded;
}

/**
 * Linear resampling fallback.
 *
 * The capture layer asks for a 16 kHz AudioContext so this should not run;
 * it exists because a browser is allowed to refuse that rate, and a slightly
 * imprecise resample is far better than feeding YAMNet 48 kHz audio and getting
 * confident nonsense.
 */
export function resampleLinear(
  samples: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;

  const ratio = fromRate / toRate;
  const length = Math.floor(samples.length / ratio);
  const output = new Float32Array(length);

  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, samples.length - 1);
    const weight = position - left;
    output[i] = (samples[left] ?? 0) * (1 - weight) + (samples[right] ?? 0) * weight;
  }

  return output;
}
