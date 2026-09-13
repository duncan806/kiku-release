import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUNDLED_BEHAVIOR_CONFIG } from '../config/loadBehaviorConfig.ts';
import { displayLabel, hasDisplayName, GROUP_NAMES_KO } from './labelNames.ts';

describe('displayLabel', () => {
  it('translates a plain AudioSet label', () => {
    assert.equal(displayLabel('Doorbell'), '초인종');
    assert.equal(displayLabel('Speech'), '말소리');
  });

  it('resolves AudioSet synonym labels through their aliases', () => {
    // YAMNet emits these exact strings.
    assert.equal(displayLabel('Thump, thud'), '쿵 소리');
    assert.equal(displayLabel('Smoke detector, smoke alarm'), '연기감지기');
    assert.equal(displayLabel('Baby cry, infant cry'), '아기 울음');
  });

  it('is case- and whitespace-insensitive', () => {
    assert.equal(displayLabel('  DOORBELL '), '초인종');
  });

  it('falls back to the raw label rather than guessing', () => {
    // A wrong translation is worse than an untranslated one: the reader cannot
    // check it against the sound.
    assert.equal(displayLabel('Zither'), 'Zither');
    assert.equal(hasDisplayName('Zither'), false);
    assert.equal(hasDisplayName('Doorbell'), true);
  });

  it('covers every label the behaviour config maps into a group', () => {
    // If a label is important enough to drive the mascot, it is important
    // enough to be readable by the person the mascot is for.
    const untranslated = Object.values(BUNDLED_BEHAVIOR_CONFIG.groups)
      .flat()
      .filter((label) => !hasDisplayName(label));

    assert.deepEqual(
      untranslated,
      [],
      `untranslated configured labels: ${untranslated.join(', ')}`,
    );
  });

  it('names every sound group', () => {
    for (const group of [
      'notification',
      'alert',
      'human',
      'animal',
      'impact',
      'unknown',
    ] as const) {
      assert.ok(GROUP_NAMES_KO[group].length > 0);
    }
  });
});
