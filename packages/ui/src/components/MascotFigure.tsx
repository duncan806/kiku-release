import type { MascotState } from '@kiku/core';
import { STATE_LABELS } from './mascotLabels.ts';

export interface MascotFigureProps {
  readonly state: MascotState;
  readonly urgency: 1 | 2 | 3 | null;
}

/**
 * PLACEHOLDER ARTWORK.
 *
 * A CSS blob with eyes. It exists so the behaviour pipeline can be seen working
 * without waiting for a designer, and it is meant to be thrown away. What must
 * survive the rewrite is the contract: the figure is a pure function of
 * `MascotState`, it holds no state of its own, and it never decides anything.
 */
export function MascotFigure({ state, urgency }: MascotFigureProps): React.JSX.Element {
  return (
    <div
      className="kiku-mascot"
      data-state={state}
      data-urgency={urgency ?? 0}
      role="img"
      aria-label={`키쿠 상태: ${STATE_LABELS[state]}`}
    >
      <div className="kiku-mascot__body">
        <div className="kiku-mascot__face">
          <span className="kiku-mascot__eye kiku-mascot__eye--left" />
          <span className="kiku-mascot__eye kiku-mascot__eye--right" />
          <span className="kiku-mascot__mouth" />
        </div>
        <span className="kiku-mascot__ear kiku-mascot__ear--left" />
        <span className="kiku-mascot__ear kiku-mascot__ear--right" />
      </div>
      <div className="kiku-mascot__shadow" />
    </div>
  );
}
