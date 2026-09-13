import type { MascotState } from '@kiku/core';

/**
 * Korean names for each mascot state, used for the accessible label on the
 * figure and for the dev HUD.
 *
 * Kept out of MascotFigure.tsx so that file exports a component and nothing
 * else, which is what React Fast Refresh needs.
 */
export const STATE_LABELS: Readonly<Record<MascotState, string>> = {
  sleeping: '자는 중',
  idle: '대기 중',
  alert: '뭔가 들림',
  startle: '놀람',
  run_to_door: '문으로 달려감',
  sign: '알려줌',
  turn_around: '뒤돌아봄',
  missed: '놓침',
};
