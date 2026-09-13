import { useState } from 'react';
import type { EventLogEntry } from '@kiku/core';
import { EventLogList } from './EventLogList.tsx';

export interface HistoryPanelProps {
  readonly entries: readonly EventLogEntry[];
  /** Events since the user last opened the list. */
  readonly unseenCount: number;
  readonly onOpen: () => void;
  readonly showModelDetail?: boolean;
}

/**
 * "Did I miss anything?"
 *
 * Collapsed by default, because Kiku is a mascot and not a dashboard. But it has
 * to exist: a speech bubble lasts a few seconds, and the user this is built for
 * cannot ask the room what happened while they were away from the desk. Without
 * a history, every sound they were not looking at is simply lost.
 *
 * The unseen count is the part that does the work - it answers the question
 * without being opened at all.
 */
export function HistoryPanel({
  entries,
  unseenCount,
  onOpen,
  showModelDetail = false,
}: HistoryPanelProps): React.JSX.Element {
  const [open, setOpen] = useState(false);

  const toggle = (): void => {
    const next = !open;
    setOpen(next);
    if (next) onOpen();
  };

  return (
    <section className="kiku-history" data-open={open}>
      <button
        type="button"
        className="kiku-history__toggle"
        onClick={toggle}
        aria-expanded={open}
        aria-controls="kiku-history-list"
      >
        <span className="kiku-history__title">지난 소리</span>
        {unseenCount > 0 ? (
          <span className="kiku-history__badge" aria-label={`확인하지 않은 소리 ${unseenCount}건`}>
            {unseenCount > 99 ? '99+' : unseenCount}
          </span>
        ) : (
          <span className="kiku-history__count">{entries.length}</span>
        )}
        <span className="kiku-history__chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>

      <div id="kiku-history-list" hidden={!open}>
        <EventLogList entries={entries} showModelDetail={showModelDetail} />
      </div>
    </section>
  );
}
