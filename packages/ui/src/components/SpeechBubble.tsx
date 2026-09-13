import type { Urgency } from '@kiku/shared';

export interface SpeechBubbleProps {
  readonly line: string | null;
  readonly urgency: Urgency | null;
  readonly onDismiss?: () => void;
}

/**
 * The speech bubble is Kiku's primary output channel - not a notification toast.
 *
 * It is announced politely rather than assertively: `aria-live="polite"` matters
 * because a screen reader user who is also deaf must not have the bubble
 * interrupt whatever else is being read.
 */
export function SpeechBubble({ line, urgency, onDismiss }: SpeechBubbleProps): React.JSX.Element {
  const visible = line !== null && line.length > 0;

  return (
    <div
      className="kiku-bubble"
      data-visible={visible}
      data-urgency={urgency ?? 0}
      aria-live="polite"
      aria-atomic="true"
    >
      {visible ? (
        <button type="button" className="kiku-bubble__inner" onClick={onDismiss}>
          <span className="kiku-bubble__text">{line}</span>
          <span className="kiku-bubble__hint">확인</span>
        </button>
      ) : null}
    </div>
  );
}
