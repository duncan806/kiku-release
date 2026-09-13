import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Emitter } from '@kiku/shared';
import type { Clock, Unsubscribe } from '@kiku/shared';
import type { ClassificationResult, SoundSource, SoundSourceStatus } from '@kiku/audio';
import { BUNDLED_BEHAVIOR_CONFIG } from '../config/loadBehaviorConfig.ts';
import { LocalJudgmentEngine } from '../judgment/localJudgmentEngine.ts';
import { InMemoryUserSoundMemory } from '../memory/userSoundMemory.ts';
import { KikuRuntime } from './kikuRuntime.ts';

/**
 * A source that can emit an embedding alongside the label, the way YAMNet does.
 * `SimulatedSoundSource` deliberately cannot, because a dev button has no audio
 * behind it - so teaching needs this to be exercised.
 */
class EmbeddingSoundSource implements SoundSource {
  readonly id = 'test-source@0';
  readonly kind = 'microphone' as const;
  readonly #results = new Emitter<ClassificationResult>();
  readonly #errors = new Emitter<Error>();
  listening = false;

  async start(): Promise<void> {
    this.listening = true;
  }
  async stop(): Promise<void> {
    this.listening = false;
  }
  onResult(listener: (result: ClassificationResult) => void): Unsubscribe {
    return this.#results.subscribe(listener);
  }
  onError(listener: (error: Error) => void): Unsubscribe {
    return this.#errors.subscribe(listener);
  }
  getStatus(): SoundSourceStatus {
    return { classifierId: 'yamnet@1', labelCount: 521, degraded: false, reason: null };
  }

  /** A full ranked list, the way a real classifier reports one. */
  emitRanked(classifications: { label: string; score: number }[]): void {
    this.#results.emit({
      timestamp: NOON,
      loudness: 0.4,
      classifications,
      sourceId: this.id,
    });
  }

  emit(label: string, embedding?: Float32Array): void {
    this.#results.emit({
      timestamp: NOON,
      loudness: 0.4,
      classifications: [{ label, score: 0.9 }],
      ...(embedding === undefined ? {} : { embedding }),
      sourceId: this.id,
    });
  }
}

const NOON = Date.UTC(2026, 0, 1, 12, 0, 0) + new Date().getTimezoneOffset() * 60_000;

function createTestClock(): Clock & { advance(ms: number): void } {
  let current = NOON;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; handler: () => void }>();
  return {
    now: () => current,
    setTimeout(handler, ms) {
      const handle = nextHandle++;
      timers.set(handle, { at: current + ms, handler });
      return handle;
    },
    clearTimeout(handle) {
      timers.delete(handle);
    },
    advance(ms) {
      current += ms;
      for (const [handle, timer] of [...timers]) {
        if (timer.at <= current) {
          timers.delete(handle);
          timer.handler();
        }
      }
    },
  };
}

function createRuntime() {
  const clock = createTestClock();
  const source = new EmbeddingSoundSource();
  const memory = new InMemoryUserSoundMemory();
  const runtime = new KikuRuntime({
    config: BUNDLED_BEHAVIOR_CONFIG,
    sources: [source],
    judgment: new LocalJudgmentEngine(BUNDLED_BEHAVIOR_CONFIG),
    memory,
    clock,
  });
  return { clock, source, memory, runtime };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('feedback flow', () => {
  it('asks about a sound it has not heard before', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Doorbell', new Float32Array(1024).fill(0.1));
    await settle();

    const { feedback, mascot } = runtime.getState();
    assert.ok(feedback);
    assert.equal(feedback.reason, 'novel-label');
    assert.equal(feedback.canTeach, true);
    // The reaction still happened; the question is on top of it, not instead.
    assert.equal(mascot.state, 'run_to_door');
  });

  it('reports what the recogniser can actually do', async () => {
    const { runtime } = createRuntime();
    await runtime.start();

    assert.equal(runtime.getState().recognition?.classifierId, 'yamnet@1');
    assert.equal(runtime.getState().recognition?.labelCount, 521);
    assert.equal(runtime.getState().recognition?.degraded, false);
  });

  it('stores an embedding under the name the user gives it', async () => {
    const { runtime, source, memory } = createRuntime();
    await runtime.start();

    const embedding = new Float32Array(1024).fill(0.25);
    source.emit('Ding-dong', embedding);
    await settle();

    const request = runtime.getState().feedback;
    assert.ok(request);
    await runtime.answerFeedback(request.id, { kind: 'teach', name: '우리 집 초인종' });

    const taught = await memory.list();
    assert.equal(taught.length, 1);
    assert.equal(taught[0]?.name, '우리 집 초인종');
    assert.equal(taught[0]?.dimensions, 1024);
    assert.equal(taught[0]?.providerId, 'yamnet@1');

    // And it shows up in the state the UI reads.
    assert.equal(runtime.getState().taughtSounds.length, 1);
    assert.equal(runtime.getState().feedback, null);
  });

  it('records a confirmation against the event log', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Dog', new Float32Array(1024).fill(0.3));
    await settle();

    const request = runtime.getState().feedback;
    assert.ok(request);
    await runtime.answerFeedback(request.id, { kind: 'correct' });

    assert.equal(runtime.getState().log[0]?.feedback, 'correct');
  });

  it('records a rejection too, so wrong labels are measurable', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Cat', new Float32Array(1024).fill(0.3));
    await settle();

    const request = runtime.getState().feedback;
    assert.ok(request);
    await runtime.answerFeedback(request.id, { kind: 'wrong' });

    assert.equal(runtime.getState().log[0]?.feedback, 'wrong');
  });

  it('can still be taught after a burst of later sounds', async () => {
    // Regression: with a real classifier an event arrives every few hundred
    // milliseconds, and the bounded embedding buffer evicted the pending
    // question's vector long before anyone could answer it. Teaching then
    // failed with "the time to remember has passed" every single time.
    const { runtime, source, memory } = createRuntime();
    await runtime.start();

    source.emit('Ding-dong', new Float32Array(1024).fill(0.25));
    await settle();
    const request = runtime.getState().feedback;
    assert.ok(request);
    assert.equal(request.canTeach, true);

    // Far more events than the buffer holds, exactly as a live microphone does.
    for (let i = 0; i < 40; i += 1) {
      source.emit(`Filler ${i}`, new Float32Array(1024).fill(0.01 * i));
      await settle();
    }

    await runtime.answerFeedback(request.id, { kind: 'teach', name: '우리 집 초인종' });

    const taught = await memory.list();
    assert.equal(taught.length, 1);
    assert.equal(taught[0]?.name, '우리 집 초인종');
    assert.equal(runtime.getState().error, null);
  });

  it('cannot offer to teach a sound that arrived without an embedding', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Slam');
    await settle();

    assert.equal(runtime.getState().feedback?.canTeach, false);
  });

  it('withdraws an unanswered question instead of nagging', async () => {
    const { runtime, source, clock } = createRuntime();
    await runtime.start();

    source.emit('Glass', new Float32Array(1024).fill(0.2));
    await settle();
    assert.ok(runtime.getState().feedback);

    clock.advance(BUNDLED_BEHAVIOR_CONFIG.feedback.promptTimeoutSeconds * 1000 + 1000);
    assert.equal(runtime.getState().feedback, null);
  });

  it('ignores an answer aimed at a question that is no longer on screen', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Bell', new Float32Array(1024).fill(0.2));
    await settle();
    const request = runtime.getState().feedback;
    assert.ok(request);

    await runtime.answerFeedback(request.id, { kind: 'correct' });
    // A second, late click must not relabel anything.
    await runtime.answerFeedback(request.id, { kind: 'wrong' });

    assert.equal(runtime.getState().log[0]?.feedback, 'correct');
  });

  it('asks only one question at a time', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Doorbell', new Float32Array(1024).fill(0.1));
    await settle();
    const first = runtime.getState().feedback?.id;

    source.emit('Siren', new Float32Array(1024).fill(0.1));
    await settle();

    assert.equal(runtime.getState().feedback?.id, first);
  });

  it('drops retained embeddings when it stops listening', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emit('Doorbell', new Float32Array(1024).fill(0.1));
    await settle();

    await runtime.stop();
    assert.equal(runtime.getState().feedback, null);
  });
});

describe('taught-sound recognition', () => {
  /** A vector close to `base`, the way two recordings of one doorbell would be. */
  function near(base: Float32Array, jitter: number): Float32Array {
    const out = Float32Array.from(base);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = (out[i] ?? 0) + (i % 7) * jitter;
    }
    return out;
  }

  it('recognises a sound the user named, and calls it by that name', async () => {
    // This is the loop closing: teach once, and the next time the same sound
    // arrives Kiku reports the user's name for it instead of the model's label.
    // It only works because thresholds.nn_cosine is measured rather than 0.
    const { runtime, source } = createRuntime();
    await runtime.start();

    const doorbell = new Float32Array(1024).fill(0.25);
    source.emit('Ding-dong', doorbell);
    await settle();

    const request = runtime.getState().feedback;
    assert.ok(request);
    await runtime.answerFeedback(request.id, { kind: 'teach', name: '우리 집 초인종' });

    // The same doorbell again, recorded slightly differently.
    source.emit('Ding-dong', near(doorbell, 0.0004));
    await settle();

    const entry = runtime.getState().log[0];
    assert.equal(entry?.line, '우리 집 초인종 소리예요.');
    assert.equal(entry?.group, 'notification');
  });

  it('does not claim a match for a different sound', async () => {
    // A false match means Kiku says "우리 집 초인종" about the neighbour's dog.
    // The threshold is set for a 1% false-match rate, measured on ESC-50.
    const { runtime, source } = createRuntime();
    await runtime.start();

    const doorbell = new Float32Array(1024).fill(0.25);
    source.emit('Ding-dong', doorbell);
    await settle();

    const request = runtime.getState().feedback;
    assert.ok(request);
    await runtime.answerFeedback(request.id, { kind: 'teach', name: '우리 집 초인종' });

    // Something unrelated: alternating sign makes cosine ~0.
    const other = new Float32Array(1024);
    for (let i = 0; i < other.length; i += 1) other[i] = i % 2 === 0 ? 0.3 : -0.3;
    source.emit('Dog', other);
    await settle();

    const entry = runtime.getState().log[0];
    assert.equal(entry?.label, 'Dog');
    assert.notEqual(entry?.line, '우리 집 초인종 소리예요.');
  });
});

describe('ambient filtering with a ranked classifier', () => {
  it('reaches past room tone to a confident event underneath it', async () => {
    // Measured on ESC-50: 42% of clips holding a real Kiku-relevant sound have
    // an ambient top-1, because a short event inside a longer window loses the
    // max to Silence. Refusing to look underneath threw away a third of them.
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emitRanked([
      { label: 'Silence', score: 0.98 },
      { label: 'Doorbell', score: 0.62 },
      { label: 'Rustle', score: 0.03 },
    ]);
    await settle();

    assert.equal(runtime.getState().log[0]?.label, 'Doorbell');
    assert.equal(runtime.getState().mascot.state, 'run_to_door');
  });

  it('still rejects a runner-up that is only the noise floor', async () => {
    // What the threshold is actually for. Observed live: a quiet room yields
    // non-ambient labels around 0.03-0.09, well under the measured 0.3.
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emitRanked([
      { label: 'Silence', score: 0.72 },
      { label: 'Rustle', score: 0.03 },
      { label: 'Animal', score: 0.01 },
    ]);
    await settle();

    assert.equal(runtime.getState().log.length, 0);
    assert.equal(runtime.getState().mascot.state, 'idle');
  });

  it('produces nothing when every label is ambient', async () => {
    const { runtime, source } = createRuntime();
    await runtime.start();

    source.emitRanked([
      { label: 'Silence', score: 0.99 },
      { label: 'White noise', score: 0.2 },
    ]);
    await settle();

    assert.equal(runtime.getState().log.length, 0);
    assert.equal(runtime.getState().feedback, null);
  });
});
