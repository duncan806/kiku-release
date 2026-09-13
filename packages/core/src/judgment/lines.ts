import type { SoundGroup } from '@kiku/audio';

/**
 * Speech-bubble copy.
 *
 * Kiku speaks Korean by default. These lines are written as *observations*, not
 * instructions or guarantees: "초인종이에요" ("it's the doorbell"), never
 * "누가 왔으니 나가세요" ("someone is here, go to the door"). Kiku reports what it
 * thinks it heard and lets the user decide.
 *
 * Nothing in here may describe direction or distance.
 */

/** Matched first, case-insensitively, against the classifier label. */
export const LINES_BY_LABEL: Readonly<Record<string, string>> = {
  doorbell: '초인종이에요.',
  'ding-dong': '초인종 소리 같아요.',
  'microwave oven': '전자레인지가 울렸어요.',
  alarm: '알람이 울리고 있어요.',
  bell: '어디선가 벨이 울려요.',
  siren: '사이렌 소리가 들려요.',
  'fire alarm': '화재경보기 소리 같아요.',
  'smoke detector': '연기감지기 소리 같아요.',
  speech: '누가 말하고 있어요.',
  screaming: '누가 크게 소리쳤어요.',
  'baby cry': '아기 우는 소리가 들려요.',
  dog: '강아지가 짖고 있어요.',
  cat: '고양이 소리가 들려요.',
  glass: '유리 깨지는 소리가 났어요.',
  slam: '문이 세게 닫혔어요.',
  thump: '뭔가 부딪히는 소리가 났어요.',
};

/** Fallback when the label is known to a group but has no line of its own. */
export const LINES_BY_GROUP: Readonly<Record<SoundGroup, string>> = {
  notification: '무슨 알림 소리가 났어요.',
  alert: '경보음 같은 소리가 들려요.',
  human: '누가 불러요.',
  animal: '동물 소리가 들려요.',
  impact: '뭔가 부딪히는 소리가 났어요.',
  unknown: '무슨 소리가 났어요.',
};

/** Shown when the mascot notices a loud sound before it knows what it was. */
export const LINE_UNCLASSIFIED = '어? 무슨 소리지?';

/** Shown when an event went unacknowledged long enough to lapse. */
export const LINE_MISSED = '아까 무슨 소리가 났었어요.';

/** Used when the sound matched something the user taught Kiku. */
export function lineForTaughtSound(name: string): string {
  return `${name} 소리예요.`;
}

export function lineForRepetition(base: string, repetitionCount: number): string {
  if (repetitionCount <= 1) return base;
  return `${base} (${repetitionCount}번째)`;
}
