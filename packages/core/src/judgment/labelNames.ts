import type { SoundGroup } from '@kiku/audio';
import { labelAliases } from '../config/behaviorConfig.ts';

/**
 * Korean display names for model labels.
 *
 * YAMNet emits AudioSet strings - `Thump, thud`, `Rodents, rats, mice`,
 * `Beep, bleep` - and Kiku's users read Korean. Showing them the raw English is
 * showing them the model's internals.
 *
 * This deliberately does NOT cover all 521 classes. It covers what
 * `config/behavior.json` maps plus the labels that actually turn up in a room,
 * and {@link displayLabel} falls back to the raw string for everything else.
 * A wrong translation would be worse than an untranslated one: the person
 * reading it cannot check it against the sound.
 *
 * Keys are aliases, not only full AudioSet names: the config writes
 * `"Smoke detector"` where the model says `"Smoke detector, smoke alarm"`, and
 * both have to resolve. A test asserts every configured label lands here.
 */
export const LABEL_NAMES_KO: Readonly<Record<string, string>> = {
  // notification
  doorbell: '초인종',
  'ding-dong': '초인종',
  'microwave oven': '전자레인지',
  alarm: '알람',
  'alarm clock': '자명종',
  bell: '벨',
  'telephone bell ringing': '전화벨',
  ringtone: '벨소리',
  telephone: '전화',
  buzzer: '부저',
  'beep, bleep': '삐 소리',

  // alert
  siren: '사이렌',
  'civil defense siren': '민방위 사이렌',
  'emergency vehicle': '긴급차량',
  'ambulance (siren)': '구급차',
  'police car (siren)': '경찰차',
  'fire engine, fire truck (siren)': '소방차',
  'fire engine': '소방차',
  'fire truck (siren)': '소방차',
  'fire alarm': '화재경보기',
  'smoke detector, smoke alarm': '연기감지기',
  'smoke detector': '연기감지기',
  'smoke alarm': '연기감지기',

  // human
  speech: '말소리',
  'male speech, man speaking': '말소리',
  'female speech, woman speaking': '말소리',
  conversation: '대화',
  shout: '고함',
  screaming: '비명',
  'baby cry, infant cry': '아기 울음',
  'baby cry': '아기 울음',
  'crying, sobbing': '우는 소리',
  laughter: '웃음',
  applause: '박수',
  clapping: '박수',
  sneeze: '재채기',
  cough: '기침',
  knock: '노크',
  'door knock': '노크',

  // animal
  dog: '개',
  bark: '개 짖는 소리',
  howl: '개 우는 소리',
  'domestic animals, pets': '반려동물',
  'domestic animals': '반려동물',
  pets: '반려동물',
  cat: '고양이',
  meow: '고양이 울음',
  'wild animals': '동물',
  animal: '동물',
  bird: '새',
  owl: '올빼미',

  // impact
  glass: '유리',
  shatter: '깨지는 소리',
  slam: '쾅 닫힘',
  'thump, thud': '쿵 소리',
  thump: '쿵 소리',
  thud: '쿵 소리',
  crash: '충돌음',
  bang: '쾅 소리',
  crack: '갈라지는 소리',
  explosion: '폭발음',

  // everyday things that show up constantly and would otherwise read as noise
  'computer keyboard': '키보드',
  typing: '타자 소리',
  'typing on a keyboard': '타자 소리',
  'mouse click': '마우스 클릭',
  door: '문',
  'cupboard open or close': '문 여닫음',
  'water tap, faucet': '수도',
  music: '음악',
  television: 'TV',
  radio: '라디오',
  vehicle: '차량',
  'car passing by': '지나가는 차',
  rustle: '부스럭거림',
  rattle: '달그락거림',
  'coin (dropping)': '동전 소리',

  // ambience - normally filtered, but can appear in a log
  silence: '조용함',
  'inside, small room': '실내',
  'inside, large room or hall': '넓은 실내',
  'environmental noise': '환경 소음',
  'white noise': '백색 소음',
  hum: '웅웅거림',
};

export const GROUP_NAMES_KO: Readonly<Record<SoundGroup, string>> = {
  notification: '알림',
  alert: '경보',
  human: '사람',
  animal: '동물',
  impact: '충격',
  unknown: '미분류',
};

/**
 * Korean name for a model label, or the label itself when there is no
 * translation.
 *
 * Falls back through AudioSet's synonym aliases, so `"Thump, thud"` resolves
 * even if only `"thump"` is listed.
 */
export function displayLabel(label: string): string {
  for (const alias of labelAliases(label)) {
    const name = LABEL_NAMES_KO[alias];
    if (name !== undefined) return name;
  }
  return label;
}

/** True when {@link displayLabel} returned a translation rather than the raw label. */
export function hasDisplayName(label: string): boolean {
  return displayLabel(label) !== label;
}
