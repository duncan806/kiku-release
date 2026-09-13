import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SoundEvent } from '../events/soundEvent.ts';
import { BUNDLED_BEHAVIOR_CONFIG } from '../config/loadBehaviorConfig.ts';
import { groupForLabel, labelAliases } from '../config/behaviorConfig.ts';
import { LocalJudgmentEngine } from './localJudgmentEngine.ts';

function event(overrides: Partial<SoundEvent> = {}): SoundEvent {
  return {
    id: 'evt_test',
    timestamp: Date.UTC(2026, 0, 1, 12, 0, 0),
    label: 'Doorbell',
    group: 'notification',
    confidence: 0.9,
    loudness: 0.4,
    source: 'simulated',
    repetitionCount: 1,
    ...overrides,
  };
}

describe('LocalJudgmentEngine', () => {
  const engine = new LocalJudgmentEngine(BUNDLED_BEHAVIOR_CONFIG);

  it('maps a doorbell to the run_to_door action from config', () => {
    const judgment = engine.judge({ event: event(), recentEvents: [], hour: 12 });

    assert.equal(judgment.line, '초인종이에요.');
    assert.equal(judgment.urgency, 2);
    assert.equal(judgment.action, 'run_to_door');
  });

  it('turns around for speech rather than transcribing it', () => {
    const judgment = engine.judge({
      event: event({ label: 'Speech', group: 'human' }),
      recentEvents: [],
      hour: 12,
    });

    assert.equal(judgment.action, 'turn_around');
    assert.equal(judgment.line, '누가 말하고 있어요.');
  });

  it('startles at an impact and treats it as the highest urgency', () => {
    const judgment = engine.judge({
      event: event({ label: 'Glass', group: 'impact' }),
      recentEvents: [],
      hour: 12,
    });

    assert.equal(judgment.action, 'startle');
    assert.equal(judgment.urgency, 3);
  });

  it('escalates when the same sound repeats', () => {
    const calm = engine.judge({
      event: event({ group: 'animal', label: 'Dog' }),
      recentEvents: [],
      hour: 12,
    });
    const insistent = engine.judge({
      event: event({ group: 'animal', label: 'Dog', repetitionCount: 4 }),
      recentEvents: [],
      hour: 12,
    });

    assert.equal(calm.urgency, 1);
    assert.equal(insistent.urgency, 2);
    assert.match(insistent.line, /4번째/);
  });

  it('prefers a user-taught name over the generic model label', () => {
    const judgment = engine.judge({
      event: event({
        label: 'Bell',
        taught: { id: 'taught_1', name: '우리 집 초인종', similarity: 0.91 },
      }),
      recentEvents: [],
      hour: 12,
    });

    assert.equal(judgment.line, '우리 집 초인종 소리예요.');
  });

  it('is deterministic: the same input always yields the same judgment', () => {
    const input = { event: event(), recentEvents: [], hour: 9 };
    assert.deepEqual(engine.judge(input), engine.judge(input));
  });
});

describe('groupForLabel', () => {
  it('maps a plain AudioSet label to its group', () => {
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Doorbell'), 'notification');
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Speech'), 'human');
  });

  it('matches AudioSet synonym labels alias by alias', () => {
    // YAMNet emits these exact strings; the config lists only one alias each.
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Smoke detector, smoke alarm'), 'alert');
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Baby cry, infant cry'), 'human');
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Thump, thud'), 'impact');
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Bark'), 'animal');
  });

  it('is case- and whitespace-insensitive', () => {
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, '  doorbell '), 'notification');
  });

  it('returns unknown rather than guessing', () => {
    assert.equal(groupForLabel(BUNDLED_BEHAVIOR_CONFIG, 'Zither'), 'unknown');
  });

  it('splits only the model label, never the configured name', () => {
    // "Glass" is configured; a model label of "Glass" matches, but a configured
    // entry can never widen itself into matching something else.
    assert.deepEqual(
      [...labelAliases('Smoke detector, smoke alarm')],
      ['smoke detector, smoke alarm', 'smoke detector', 'smoke alarm'],
    );
  });
});
