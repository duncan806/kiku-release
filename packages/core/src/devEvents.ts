import type { SimulatedEmission } from '@kiku/audio';

/**
 * The catalogue behind the dev control panel.
 *
 * These produce classifier *labels*, not mascot states. A dev button emits a
 * label into `SimulatedSoundSource` and then keeps its hands off: grouping,
 * thresholds, judgment and the state machine all run for real. If a button
 * appears to do the wrong thing, the bug is in the pipeline or in
 * `config/behavior.json`, which is exactly the point.
 */
export interface DevEventDefinition {
  readonly id: string;
  /** Korean label for the button, matching the product's UI language. */
  readonly title: string;
  readonly emission: SimulatedEmission;
}

export const DEV_EVENTS: readonly DevEventDefinition[] = [
  {
    id: 'doorbell',
    title: '초인종',
    emission: { label: 'Doorbell', score: 0.94, loudness: 0.42 },
  },
  {
    id: 'speech',
    title: '사람 말소리',
    emission: { label: 'Speech', score: 0.81, loudness: 0.18 },
  },
  {
    id: 'impact',
    title: '충격음',
    emission: { label: 'Glass', score: 0.77, loudness: 0.66 },
  },
  {
    id: 'animal',
    title: '동물',
    emission: { label: 'Dog', score: 0.88, loudness: 0.31 },
  },
  {
    id: 'alarm',
    title: '경보음',
    emission: { label: 'Fire alarm', score: 0.9, loudness: 0.71 },
  },
  {
    id: 'unknown',
    title: '미분류 소리',
    emission: { label: 'Chirp', score: 0.35, loudness: 0.22 },
  },
];
