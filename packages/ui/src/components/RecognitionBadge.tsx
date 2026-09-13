import type { SoundSourceStatus } from '@kiku/audio';

export interface RecognitionBadgeProps {
  readonly status: SoundSourceStatus | null;
  readonly taughtCount: number;
}

/**
 * What Kiku can actually recognise right now.
 *
 * This is not a debug readout. "Listening" and "listening but recognising
 * nothing" look identical from the outside, and the person relying on Kiku is
 * the one who cannot tell the difference by ear. So a degraded classifier is
 * stated plainly rather than logged to a console nobody opens.
 */
export function RecognitionBadge({
  status,
  taughtCount,
}: RecognitionBadgeProps): React.JSX.Element | null {
  if (status === null) return null;

  const degraded = status.degraded || status.labelCount === 0;

  return (
    <p className="kiku-recognition" data-degraded={degraded}>
      <span className="kiku-recognition__label">인식</span>
      {degraded ? (
        <span className="kiku-recognition__value">
          꺼짐 — 소리를 구분하지 못해요
          <span className="kiku-recognition__hint">pnpm fetch:model</span>
        </span>
      ) : (
        <span className="kiku-recognition__value">
          {status.classifierId} · {status.labelCount}종
          {taughtCount > 0 ? (
            <span className="kiku-recognition__taught">+{taughtCount}</span>
          ) : null}
        </span>
      )}
    </p>
  );
}
