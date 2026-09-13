import type { EventLogEntry } from '@kiku/core';
import { displayLabel, GROUP_NAMES_KO, hasDisplayName } from '@kiku/core';

export interface EventLogListProps {
  readonly entries: readonly EventLogEntry[];
  /** Show the raw model label and confidence alongside the Korean name. */
  readonly showModelDetail?: boolean;
}

/**
 * Metadata-only history.
 *
 * This is the part a user actually comes back to. Someone who stepped away from
 * the desk cannot ask the room what happened while they were gone, so the list
 * has to answer "did I miss anything?" at a glance and in their own language.
 *
 * Everything shown is a number, a label, or a line Kiku wrote itself. There is
 * no playback control and there never will be, because there is nothing to
 * play back.
 */
export function EventLogList({
  entries,
  showModelDetail = false,
}: EventLogListProps): React.JSX.Element {
  if (entries.length === 0) {
    return <p className="kiku-log__empty">아직 감지된 소리가 없어요.</p>;
  }

  return (
    <ol className="kiku-log">
      {entries.map((entry) => {
        const name = displayLabel(entry.label);
        const translated = hasDisplayName(entry.label);

        return (
          <li
            key={entry.eventId}
            className="kiku-log__row"
            data-urgency={entry.urgency}
            data-feedback={entry.feedback}
          >
            <time className="kiku-log__time" dateTime={new Date(entry.timestamp).toISOString()}>
              {formatTime(entry.timestamp)}
            </time>
            <span className="kiku-log__label">
              {name}
              {/* Keep the model's own words reachable without putting English in
                  front of a Korean reader: it is the tooltip, not the label. */}
              {translated ? <span className="kiku-log__raw">{entry.label}</span> : null}
            </span>
            <span className="kiku-log__group">{GROUP_NAMES_KO[entry.group]}</span>
            {showModelDetail ? (
              <span className="kiku-log__confidence">{Math.round(entry.confidence * 100)}%</span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}
