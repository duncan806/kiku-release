export interface ListeningBadgeProps {
  readonly listening: boolean;
  readonly error: string | null;
  readonly onToggle: () => void;
}

/**
 * Microphone status must be unambiguous and always visible.
 *
 * Someone relying on Kiku needs to know at a glance whether it is actually
 * listening, so this never animates into an ambiguous in-between state and never
 * claims to be listening when a source failed to start.
 */
export function ListeningBadge({
  listening,
  error,
  onToggle,
}: ListeningBadgeProps): React.JSX.Element {
  return (
    <div className="kiku-listening">
      <button
        type="button"
        className="kiku-listening__toggle"
        data-listening={listening}
        onClick={onToggle}
        aria-pressed={listening}
      >
        <span className="kiku-listening__dot" aria-hidden="true" />
        {listening ? '듣는 중' : '꺼짐'}
      </button>
      {error !== null ? (
        <p className="kiku-listening__error" role="status">
          {error}
        </p>
      ) : null}
    </div>
  );
}
