import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SimulatedSoundSource } from '@kiku/audio';
import type { Clock } from '@kiku/shared';
import { BUNDLED_BEHAVIOR_CONFIG } from '../config/loadBehaviorConfig.ts';
import { LocalJudgmentEngine } from '../judgment/localJudgmentEngine.ts';
import { KikuRuntime } from './kikuRuntime.ts';

/** Manual clock so held reactions can be advanced without real waiting. */
function createTestClock(): Clock & { advance(ms: number): void } {
  let current = Date.UTC(2026, 0, 1, 12, 0, 0);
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
  const simulated = new SimulatedSoundSource();
  const runtime = new KikuRuntime({
    config: BUNDLED_BEHAVIOR_CONFIG,
    sources: [simulated],
    judgment: new LocalJudgmentEngine(BUNDLED_BEHAVIOR_CONFIG),
    clock,
  });
  return { clock, simulated, runtime };
}

/** The pipeline is async; let the microtask queue drain. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Midday, so the quiet-hours urgency bump never fires during a test run. */
const NOON = Date.UTC(2026, 0, 1, 12, 0, 0) + new Date().getTimezoneOffset() * 60_000;

describe('KikuRuntime', () => {
  it('sleeps until a source is listening', () => {
    const { runtime } = createRuntime();
    assert.equal(runtime.getState().mascot.state, 'sleeping');
    assert.equal(runtime.getState().mascot.listening, false);
  });

  it('carries a simulated doorbell all the way to the mascot state', async () => {
    const { runtime, simulated } = createRuntime();
    await runtime.start();
    assert.equal(runtime.getState().mascot.state, 'idle');

    simulated.emit({ label: 'Doorbell', score: 0.94, loudness: 0.42, timestamp: NOON });
    await settle();

    const { mascot, log } = runtime.getState();
    assert.equal(mascot.state, 'run_to_door');
    assert.equal(mascot.line, '초인종이에요.');
    assert.equal(mascot.urgency, 2);
    assert.equal(log[0]?.label, 'Doorbell');
    assert.equal(log[0]?.group, 'notification');
  });

  it('returns to idle once the reaction has been held', async () => {
    const { runtime, simulated, clock } = createRuntime();
    await runtime.start();

    simulated.emit({ label: 'Dog', timestamp: NOON });
    await settle();
    assert.equal(runtime.getState().mascot.state, 'sign');

    clock.advance(60_000);
    assert.equal(runtime.getState().mascot.state, 'idle');
    assert.equal(runtime.getState().mascot.line, null);
  });

  it('clears the bubble when the user acknowledges it', async () => {
    const { runtime, simulated } = createRuntime();
    await runtime.start();

    simulated.emit({ label: 'Fire alarm', timestamp: NOON });
    await settle();
    assert.equal(runtime.getState().mascot.state, 'startle');

    runtime.acknowledge();
    assert.equal(runtime.getState().mascot.state, 'idle');
    assert.equal(runtime.getState().mascot.line, null);
  });

  it('logs metadata only - no audio-bearing field is ever present', async () => {
    const { runtime, simulated } = createRuntime();
    await runtime.start();

    simulated.emit({ label: 'Glass', timestamp: NOON });
    await settle();

    const entry = runtime.getState().log[0];
    assert.ok(entry);
    assert.deepEqual(Object.keys(entry).sort(), [
      'action',
      'confidence',
      'eventId',
      'feedback',
      'group',
      'label',
      'line',
      'loudness',
      'timestamp',
      'urgency',
    ]);
  });

  it('goes back to sleep when every source stops', async () => {
    const { runtime } = createRuntime();
    await runtime.start();
    await runtime.stop();

    assert.equal(runtime.getState().mascot.state, 'sleeping');
    assert.equal(runtime.getState().mascot.listening, false);
  });
});

describe('quiet hours', () => {
  it('raises urgency for the same sound in the middle of the night', async () => {
    const { runtime, simulated } = createRuntime();
    await runtime.start();

    const midnight = Date.UTC(2026, 0, 1, 2, 0, 0) + new Date().getTimezoneOffset() * 60_000;
    simulated.emit({ label: 'Doorbell', timestamp: midnight });
    await settle();

    assert.equal(runtime.getState().mascot.urgency, 3);
  });
});

describe('unclassified sounds', () => {
  it('stays silent while the loudness threshold is still unmeasured', async () => {
    const { runtime, simulated } = createRuntime();
    await runtime.start();

    // An empty classification list is what the microphone path produces today.
    simulated.emitUnclassified({ loudness: 0.99, timestamp: NOON });
    await settle();

    // `thresholds.loudness_rms` is 0 in config/behavior.json, so Kiku must not
    // claim to have heard anything.
    assert.equal(runtime.getState().mascot.state, 'idle');
    assert.equal(runtime.getState().mascot.line, null);
  });

  it('notices a loud unclassified sound once the threshold is measured', async () => {
    const clock = createTestClock();
    const simulated = new SimulatedSoundSource();
    const config = {
      ...BUNDLED_BEHAVIOR_CONFIG,
      thresholds: { ...BUNDLED_BEHAVIOR_CONFIG.thresholds, loudnessRms: 0.3 },
    };
    const runtime = new KikuRuntime({
      config,
      sources: [simulated],
      judgment: new LocalJudgmentEngine(config),
      clock,
    });
    await runtime.start();

    simulated.emitUnclassified({ loudness: 0.1, timestamp: NOON });
    await settle();
    assert.equal(runtime.getState().mascot.state, 'idle');

    simulated.emitUnclassified({ loudness: 0.8, timestamp: NOON });
    await settle();
    assert.equal(runtime.getState().mascot.state, 'alert');
  });
});

describe('ambient labels', () => {
  it('ignores room tone instead of reporting it as an event', async () => {
    const { runtime, simulated } = createRuntime();
    await runtime.start();

    // What YAMNet actually returns for a quiet room, twice a second.
    simulated.emit({ label: 'Silence', score: 1, timestamp: NOON });
    await settle();
    simulated.emit({ label: 'Inside, small room', score: 0.9, timestamp: NOON });
    await settle();

    assert.equal(runtime.getState().mascot.state, 'idle');
    assert.equal(runtime.getState().log.length, 0);
  });
});
