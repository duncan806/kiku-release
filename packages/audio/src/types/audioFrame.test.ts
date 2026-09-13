import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAudioFrame, computeRms } from './index.ts';
import { cosineSimilarity } from '../embedding/index.ts';
import { parseClassMap, resampleLinear } from '../classifier/yamnet.ts';

describe('AudioFrame privacy guards', () => {
  it('refuses to be serialised', () => {
    const frame = createAudioFrame({
      samples: new Float32Array([0.1, -0.2, 0.3]),
      sampleRate: 16_000,
      startedAt: 0,
    });

    assert.throws(() => JSON.stringify(frame), /must never be serialised/);
  });

  it('zeroes and detaches its buffer on release', () => {
    const samples = new Float32Array([0.5, -0.5, 0.5, -0.5]);
    const frame = createAudioFrame({ samples, sampleRate: 16_000, startedAt: 0 });

    assert.equal(frame.released, false);
    frame.release();

    assert.equal(frame.released, true);
    assert.equal(frame.samples.length, 0);
    // The original buffer the caller handed over is wiped in place too.
    assert.deepEqual([...samples], [0, 0, 0, 0]);
  });

  it('is safe to release twice', () => {
    const frame = createAudioFrame({
      samples: new Float32Array(8),
      sampleRate: 16_000,
      startedAt: 0,
    });
    frame.release();
    assert.doesNotThrow(() => {
      frame.release();
    });
  });

  it('reports loudness as a scalar that survives release', () => {
    const frame = createAudioFrame({
      samples: new Float32Array([1, -1, 1, -1]),
      sampleRate: 16_000,
      startedAt: 0,
    });
    assert.equal(frame.rms, 1);
    frame.release();
    assert.equal(frame.rms, 1);
  });
});

describe('computeRms', () => {
  it('returns 0 for silence and for an empty buffer', () => {
    assert.equal(computeRms(new Float32Array(16)), 0);
    assert.equal(computeRms(new Float32Array(0)), 0);
  });
});

describe('cosineSimilarity', () => {
  it('scores an identical vector at 1', () => {
    const vector = new Float32Array([0.3, 0.4, 0.5]);
    assert.ok(Math.abs(cosineSimilarity(vector, vector) - 1) < 1e-6);
  });

  it('returns 0 for mismatched lengths rather than guessing', () => {
    assert.equal(cosineSimilarity(new Float32Array([1, 2]), new Float32Array([1, 2, 3])), 0);
  });
});

describe('parseClassMap', () => {
  it('reads AudioSet display names, including quoted ones with commas', () => {
    const labels = parseClassMap(
      [
        'index,mid,display_name',
        '0,/m/09x0r,Speech',
        '1,/m/05zppz,"Male speech, man speaking"',
        '2,/m/03wwcy,Doorbell',
      ].join('\n'),
    );

    assert.deepEqual(labels, ['Speech', 'Male speech, man speaking', 'Doorbell']);
  });

  it('returns an empty list rather than throwing on junk', () => {
    assert.deepEqual(parseClassMap('not a csv'), []);
  });
});

describe('resampleLinear', () => {
  it('is a no-op when the rates already match', () => {
    const samples = new Float32Array([0.1, 0.2, 0.3]);
    assert.equal(resampleLinear(samples, 16_000, 16_000), samples);
  });

  it('converts 48 kHz down to 16 kHz at a third of the length', () => {
    const samples = new Float32Array(48_000);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = Math.sin((2 * Math.PI * 440 * i) / 48_000);
    }
    const out = resampleLinear(samples, 48_000, 16_000);

    assert.equal(out.length, 16_000);
    // Amplitude must survive; a broken resampler usually flattens it.
    assert.ok(Math.max(...out) > 0.9);
  });
});
