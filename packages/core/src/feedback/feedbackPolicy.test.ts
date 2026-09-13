import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Clock } from '@kiku/shared';
import type { FeedbackConfig } from '../config/behaviorConfig.ts';
import type { SoundEvent } from '../events/soundEvent.ts';
import { FeedbackPolicy } from './feedbackPolicy.ts';

const BASE_CONFIG: FeedbackConfig = {
  askOnUnknownGroup: true,
  askOnNovelLabel: true,
  lowConfidenceBelow: 0,
  periodicEveryNEvents: 12,
  cooldownSeconds: 90,
  maxAsksPerHour: 6,
  promptTimeoutSeconds: 45,
};

function createClock(): Clock & { advanceSeconds(seconds: number): void } {
  let current = Date.UTC(2026, 0, 1, 12, 0, 0);
  return {
    now: () => current,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    advanceSeconds(seconds) {
      current += seconds * 1000;
    },
  };
}

let counter = 0;
function event(overrides: Partial<SoundEvent> = {}): SoundEvent {
  counter += 1;
  return {
    id: `evt_${counter}`,
    timestamp: Date.UTC(2026, 0, 1, 12, 0, 0),
    label: 'Doorbell',
    group: 'notification',
    confidence: 0.9,
    loudness: 0.4,
    source: 'microphone',
    repetitionCount: 1,
    ...overrides,
  };
}

function createPolicy(config: Partial<FeedbackConfig> = {}) {
  const clock = createClock();
  const policy = new FeedbackPolicy({ config: { ...BASE_CONFIG, ...config }, clock });
  return { policy, clock };
}

describe('FeedbackPolicy', () => {
  it('asks the first time it hears a label', () => {
    const { policy } = createPolicy();
    const request = policy.consider({ event: event(), canTeach: true });

    assert.ok(request);
    assert.equal(request.reason, 'novel-label');
    assert.equal(request.label, 'Doorbell');
    assert.equal(request.canTeach, true);
  });

  it('asks a different question when it cannot place the sound at all', () => {
    const { policy } = createPolicy();
    const request = policy.consider({
      event: event({ label: 'Zither', group: 'unknown' }),
      canTeach: true,
    });

    assert.equal(request?.reason, 'unknown-sound');
    // Nothing sensible to suggest, so it must not invent one.
    assert.equal(request?.suggestion, null);
  });

  it('does not ask about the same label twice', () => {
    const { policy, clock } = createPolicy();
    assert.ok(policy.consider({ event: event(), canTeach: true }));

    clock.advanceSeconds(600);
    assert.equal(policy.consider({ event: event(), canTeach: true }), null);
  });

  it('respects the cooldown between questions', () => {
    const { policy, clock } = createPolicy();
    assert.ok(policy.consider({ event: event({ label: 'Doorbell' }), canTeach: true }));

    // A different novel label, but too soon after the last question.
    clock.advanceSeconds(10);
    assert.equal(policy.consider({ event: event({ label: 'Dog' }), canTeach: true }), null);

    clock.advanceSeconds(200);
    assert.ok(policy.consider({ event: event({ label: 'Cat' }), canTeach: true }));
  });

  it('never exceeds the hourly cap', () => {
    const { policy, clock } = createPolicy({ maxAsksPerHour: 2, cooldownSeconds: 0 });

    assert.ok(policy.consider({ event: event({ label: 'A' }), canTeach: true }));
    assert.ok(policy.consider({ event: event({ label: 'B' }), canTeach: true }));
    assert.equal(policy.consider({ event: event({ label: 'C' }), canTeach: true }), null);

    clock.advanceSeconds(3601);
    assert.ok(policy.consider({ event: event({ label: 'D' }), canTeach: true }));
  });

  it('stops asking about a label the user has settled', () => {
    const { policy, clock } = createPolicy();
    policy.markKnown('Doorbell');

    clock.advanceSeconds(600);
    assert.equal(policy.consider({ event: event({ label: 'Doorbell' }), canTeach: true }), null);
  });

  it('never asks about a sound the user already taught it', () => {
    const { policy } = createPolicy();
    const request = policy.consider({
      event: event({ taught: { id: 't1', name: '우리 집 초인종', similarity: 0.93 } }),
      canTeach: true,
    });

    assert.equal(request, null);
  });

  it('leaves the low-confidence trigger off while the threshold is unmeasured', () => {
    const { policy, clock } = createPolicy({ askOnNovelLabel: false });

    // lowConfidenceBelow is 0, so even a very unsure prediction must not trigger.
    assert.equal(policy.consider({ event: event({ confidence: 0.01 }), canTeach: true }), null);

    clock.advanceSeconds(600);
    const measured = createPolicy({ askOnNovelLabel: false, lowConfidenceBelow: 0.5 });
    assert.equal(
      measured.policy.consider({ event: event({ confidence: 0.01 }), canTeach: true })?.reason,
      'low-confidence',
    );
  });

  it('spot-checks periodically once other triggers are exhausted', () => {
    const { policy, clock } = createPolicy({
      askOnNovelLabel: false,
      periodicEveryNEvents: 3,
      cooldownSeconds: 0,
    });

    assert.equal(policy.consider({ event: event(), canTeach: false }), null);
    assert.equal(policy.consider({ event: event(), canTeach: false }), null);
    const request = policy.consider({ event: event(), canTeach: false });

    assert.equal(request?.reason, 'periodic');
    // No embedding available, so naming must not be offered.
    assert.equal(request?.canTeach, false);
    clock.advanceSeconds(1);
  });

  it('marks a request as expiring when a timeout is configured', () => {
    const { policy } = createPolicy({ promptTimeoutSeconds: 30 });
    const request = policy.consider({ event: event(), canTeach: true });

    assert.ok(request);
    assert.equal(request.expiresAt - request.askedAt, 30_000);
  });
});
