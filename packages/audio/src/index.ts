export type {
  SoundGroup,
  AudioFrame,
  Classification,
  ClassificationResult,
} from './types/index.ts';
export { SOUND_GROUPS, createAudioFrame, isSoundGroup, computeRms } from './types/index.ts';

export type { AudioClassifier, DegradableClassifier } from './classifier/index.ts';
export { MockAudioClassifier, FallbackAudioClassifier, isDegradable } from './classifier/index.ts';

export type { ModelBundle, ModelBundleSource, YamnetOptions } from './classifier/yamnet.ts';
export {
  YamnetAudioClassifier,
  ModelUnavailableError,
  YAMNET_SAMPLE_RATE,
  parseClassMap,
  resampleLinear,
} from './classifier/yamnet.ts';

export type { AudioEmbeddingProvider } from './embedding/index.ts';
export { MockAudioEmbeddingProvider, cosineSimilarity } from './embedding/index.ts';

export type { AudioCapture, AudioCaptureOptions } from './capture/index.ts';
export { WebAudioCapture, NullAudioCapture, MicrophonePermissionError } from './capture/index.ts';

export type {
  SoundSource,
  SoundSourceKind,
  SoundSourceStatus,
  SimulatedEmission,
} from './source/index.ts';
export { SimulatedSoundSource, MicrophoneSoundSource } from './source/index.ts';
