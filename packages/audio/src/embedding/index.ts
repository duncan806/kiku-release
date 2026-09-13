import type { AudioFrame } from '../types/index.ts';

/**
 * Turns a frame into a fixed-size feature vector.
 *
 * This is how "teach Kiku your doorbell" will work: audio -> embedding ->
 * discard the audio -> store only the vector. Implementations must not retain
 * the frame.
 */
export interface AudioEmbeddingProvider {
  readonly id: string;
  readonly dimensions: number;
  initialize(): Promise<void>;
  embed(frame: AudioFrame): Promise<Float32Array>;
  dispose(): Promise<void>;
}

const MOCK_DIMENSIONS = 32;

/**
 * Deterministic placeholder embedding: a coarse energy profile over time bands.
 *
 * It is not a perceptually meaningful representation and is NOT suitable for
 * real nearest-neighbour matching. It exists so the memory layer can be built
 * and tested before a real embedding model is chosen.
 */
export class MockAudioEmbeddingProvider implements AudioEmbeddingProvider {
  readonly id = 'mock-embedding@0';
  readonly dimensions = MOCK_DIMENSIONS;

  async initialize(): Promise<void> {
    /* nothing to load */
  }

  async embed(frame: AudioFrame): Promise<Float32Array> {
    if (frame.released) {
      throw new Error('[kiku] embed() received a released AudioFrame');
    }
    const { samples } = frame;
    const vector = new Float32Array(this.dimensions);
    if (samples.length === 0) return vector;

    const bandSize = Math.max(1, Math.floor(samples.length / this.dimensions));
    for (let band = 0; band < this.dimensions; band += 1) {
      const start = band * bandSize;
      const end = Math.min(samples.length, start + bandSize);
      let sum = 0;
      for (let i = start; i < end; i += 1) {
        const value = samples[i] ?? 0;
        sum += value * value;
      }
      vector[band] = end > start ? Math.sqrt(sum / (end - start)) : 0;
    }

    return normalize(vector);
  }

  async dispose(): Promise<void> {
    /* nothing to free */
  }
}

function normalize(vector: Float32Array): Float32Array {
  let norm = 0;
  for (let i = 0; i < vector.length; i += 1) {
    norm += (vector[i] ?? 0) ** 2;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return vector;
  for (let i = 0; i < vector.length; i += 1) {
    vector[i] = (vector[i] ?? 0) / norm;
  }
  return vector;
}

/** Cosine similarity in [-1, 1]. Returns 0 for mismatched or empty vectors. */
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
