/**
 * Shared plumbing for the calibration scripts: load the vendored YAMNet the
 * same way the app does, decode ESC-50 WAVs, and run inference.
 *
 * Kept out of `packages/audio` because none of this ships. The app's classifier
 * is the TypeScript one; this is a measurement tool that happens to use the same
 * model file.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const YAMNET_SAMPLE_RATE = 16000;

/** Load the model exactly as the renderer does: from bytes, never from a URL. */
export async function loadYamnet(modelDir) {
  const tf = await import('@tensorflow/tfjs-core');
  await import('@tensorflow/tfjs-backend-cpu');
  const converter = await import('@tensorflow/tfjs-converter');

  await tf.setBackend('cpu');
  await tf.ready();

  const modelJson = JSON.parse(await readFile(join(modelDir, 'model.json'), 'utf8'));
  const weightSpecs = modelJson.weightsManifest.flatMap((group) => group.weights);

  const shards = [];
  for (const group of modelJson.weightsManifest) {
    for (const path of group.paths) shards.push(await readFile(join(modelDir, path)));
  }
  const merged = Buffer.concat(shards);
  const weightData = merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength);

  const model = await converter.loadGraphModel(
    tf.io.fromMemory({ modelTopology: modelJson.modelTopology, weightSpecs, weightData }),
  );

  const labels = parseClassMap(await readFile(join(modelDir, 'yamnet_class_map.csv'), 'utf8'));
  return { tf, model, labels };
}

export function parseClassMap(csv) {
  return csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const match = /^(\d+),([^,]+),(.*)$/.exec(line);
      return match === null ? null : match[3].replace(/^"(.*)"$/, '$1').trim();
    })
    .filter((label) => label !== null);
}

/**
 * Minimal RIFF/WAVE reader for 16-bit PCM.
 *
 * ESC-50 is uniformly 44.1 kHz mono 16-bit, but the chunk walk is written
 * properly anyway so a stray file with a LIST chunk does not silently decode as
 * garbage.
 */
export function decodeWav(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }

  let offset = 12;
  let format = null;
  let data = null;

  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;

    if (id === 'fmt ') {
      format = {
        audioFormat: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bitsPerSample: buffer.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buffer.subarray(body, body + size);
    }

    // Chunks are word-aligned; an odd size is followed by a pad byte.
    offset = body + size + (size % 2);
  }

  if (format === null || data === null) throw new Error('missing fmt or data chunk');
  if (format.audioFormat !== 1 || format.bitsPerSample !== 16) {
    throw new Error(`unsupported WAV: format=${format.audioFormat} bits=${format.bitsPerSample}`);
  }

  const frameCount = Math.floor(data.length / 2 / format.channels);
  const samples = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i += 1) {
    // Downmix to mono by averaging, then normalise to [-1, 1].
    let sum = 0;
    for (let channel = 0; channel < format.channels; channel += 1) {
      sum += data.readInt16LE((i * format.channels + channel) * 2);
    }
    samples[i] = sum / format.channels / 32768;
  }

  return { samples, sampleRate: format.sampleRate };
}

/** Same linear resampler the app falls back to, so measurements match runtime. */
export function resampleLinear(samples, fromRate, toRate) {
  if (fromRate === toRate || samples.length === 0) return samples;

  const ratio = fromRate / toRate;
  const length = Math.floor(samples.length / ratio);
  const output = new Float32Array(length);

  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, samples.length - 1);
    const weight = position - left;
    output[i] = samples[left] * (1 - weight) + samples[right] * weight;
  }

  return output;
}

export function computeRms(samples) {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Run YAMNet over one waveform.
 *
 * Mirrors `YamnetAudioClassifier`: outputs bound by name, scores collapsed with
 * max across patches, embedding taken from the most salient patch. If this
 * diverges from the app, the measured thresholds stop describing the app.
 */
export function runYamnet({ tf, model, labels }, waveform, ambientIndices = new Set()) {
  const input = tf.tensor1d(waveform);
  let scores;
  let embeddings;

  try {
    [scores, embeddings] = model.execute({ waveform: input }, ['Identity', 'Identity_1']);

    const scoreData = scores.dataSync();
    const embeddingData = embeddings.dataSync();
    const [patchCount, classCount] = scores.shape;
    const embeddingSize = embeddings.shape[1];

    const best = new Float32Array(classCount);
    let bestPatch = 0;
    let bestPeak = -1;

    for (let patch = 0; patch < patchCount; patch += 1) {
      let peak = 0;
      for (let index = 0; index < classCount; index += 1) {
        const value = scoreData[patch * classCount + index];
        if (value > best[index]) best[index] = value;
        // Salience ignores ambience, exactly as the app does.
        if (!ambientIndices.has(index) && value > peak) peak = value;
      }
      if (peak > bestPeak) {
        bestPeak = peak;
        bestPatch = patch;
      }
    }

    const ranked = [];
    for (let index = 0; index < classCount; index += 1) {
      if (best[index] >= 0.01) ranked.push({ label: labels[index], score: best[index] });
    }
    ranked.sort((a, b) => b.score - a.score);

    return {
      classifications: ranked.slice(0, 10),
      embedding: Float32Array.from(
        embeddingData.subarray(bestPatch * embeddingSize, (bestPatch + 1) * embeddingSize),
      ),
    };
  } finally {
    input.dispose();
    scores?.dispose();
    embeddings?.dispose();
  }
}

export function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
