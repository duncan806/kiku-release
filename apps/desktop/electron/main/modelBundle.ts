import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import type { ModelBundlePayload } from '@kiku/shared';

export interface ReadModelBundleOptions {
  readonly isDev: boolean;
}

const MODEL_ID = 'yamnet@1';
const MODEL_DIR = ['assets', 'models', 'yamnet'];

interface WeightsManifestGroup {
  readonly paths: string[];
  readonly weights: unknown[];
}

interface ModelJson {
  readonly modelTopology: unknown;
  readonly weightsManifest: WeightsManifestGroup[];
}

/**
 * Load the vendored YAMNet from disk and assemble it into something
 * `tf.io.fromMemory` accepts.
 *
 * This runs in the main process on purpose. The renderer is the process that
 * touches the microphone, and its production CSP is `connect-src 'none'` - it
 * cannot fetch a model.json even from its own origin, which is exactly the
 * property that makes "audio never leaves the device" easy to verify. So the
 * bytes are read here, where there is no audio, and handed over once.
 *
 * Returns null when the model has not been downloaded, so the renderer can fall
 * back to the mock classifier and say so rather than failing to start.
 */
export async function readModelBundle(
  options: ReadModelBundleOptions,
): Promise<ModelBundlePayload | null> {
  const dir = options.isDev
    ? join(app.getAppPath(), '..', '..', ...MODEL_DIR)
    : join(process.resourcesPath, ...MODEL_DIR);

  let modelJson: ModelJson;
  let classMapCsv: string;
  try {
    modelJson = JSON.parse(await readFile(join(dir, 'model.json'), 'utf8')) as ModelJson;
    classMapCsv = await readFile(join(dir, 'yamnet_class_map.csv'), 'utf8');
  } catch {
    return null;
  }

  if (!Array.isArray(modelJson.weightsManifest)) {
    console.warn('[kiku] model.json has no weightsManifest; ignoring the model directory');
    return null;
  }

  // Concatenate the shards in manifest order and flatten the specs the same
  // way. Order matters: the weight specs are positional against these bytes.
  const weightSpecs: unknown[] = [];
  const shards: Buffer[] = [];
  try {
    for (const group of modelJson.weightsManifest) {
      weightSpecs.push(...group.weights);
      for (const path of group.paths) {
        shards.push(await readFile(join(dir, path)));
      }
    }
  } catch (error) {
    console.warn('[kiku] a YAMNet weight shard is missing; falling back to the mock classifier');
    console.warn(error);
    return null;
  }

  const merged = Buffer.concat(shards);
  const weightData = merged.buffer.slice(
    merged.byteOffset,
    merged.byteOffset + merged.byteLength,
  ) as ArrayBuffer;

  return {
    id: MODEL_ID,
    modelTopology: modelJson.modelTopology,
    weightSpecs,
    weightData,
    classMapCsv,
  };
}
