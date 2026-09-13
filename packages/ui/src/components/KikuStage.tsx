import { useState } from 'react';
import type { SimulatedSoundSource } from '@kiku/audio';
import type { KikuRuntime } from '@kiku/core';
import { useKikuRuntime } from '../hooks/useKikuRuntime.ts';
import { MascotFigure } from './MascotFigure.tsx';
import { STATE_LABELS } from './mascotLabels.ts';
import { SpeechBubble } from './SpeechBubble.tsx';
import { ListeningBadge } from './ListeningBadge.tsx';
import { RecognitionBadge } from './RecognitionBadge.tsx';
import { FeedbackPrompt } from './FeedbackPrompt.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import { DevControls } from './DevControls.tsx';
import { WindowControls } from './WindowControls.tsx';
import type { WindowControlActions } from './WindowControls.tsx';

export interface KikuStageProps {
  readonly runtime: KikuRuntime;
  /** Passing this renders the dev panel. Omit it in production builds. */
  readonly simulated?: SimulatedSoundSource;
  /** Electron draws this on a transparent window; the web demo does not. */
  readonly draggable?: boolean;
  readonly showDevControls?: boolean;
  /**
   * Whether the window is currently ignoring mouse input. Passed in rather than
   * read here, because only the Electron host knows - and the user needs telling,
   * since in that mode none of this responds to clicks.
   */
  readonly clickThrough?: boolean;
  /**
   * Window-level actions. Only the Electron host can do these, and the web demo
   * omits them - so the menu simply does not render there.
   */
  readonly windowControls?: WindowControlActions;
  /**
   * The keyboard shortcut that toggles click-through, if one registered. Null
   * means there is no keyboard route on this machine, and the notice says so
   * rather than naming a key that does nothing.
   */
  readonly clickThroughShortcut?: string | null;
}

/** Electron accelerators are written for the OS, not for a reader. */
function formatAccelerator(accelerator: string): string {
  return accelerator.replace(/CommandOrControl/g, 'Ctrl');
}

/**
 * The whole mascot surface, shared verbatim by the Electron renderer and the web
 * demo. Neither app owns a copy of this markup, and neither app may reimplement
 * any part of it.
 */
export function KikuStage({
  runtime,
  simulated,
  draggable = false,
  showDevControls = false,
  clickThrough = false,
  windowControls,
  clickThroughShortcut = null,
}: KikuStageProps): React.JSX.Element {
  const { mascot, log, error, feedback, recognition, taughtSounds } = useKikuRuntime(runtime);
  const devVisible = showDevControls && simulated !== undefined;

  // Everything newer than this is something the user has not looked at.
  const [lastSeenAt, setLastSeenAt] = useState(() => Date.now());
  const unseenCount = log.filter((entry) => entry.timestamp > lastSeenAt).length;

  return (
    <div className="kiku-stage" data-draggable={draggable} data-urgency={mascot.urgency ?? 0}>
      <div className="kiku-stage__mascot">
        <SpeechBubble
          line={mascot.line}
          urgency={mascot.urgency}
          onDismiss={() => {
            runtime.acknowledge();
          }}
        />
        <MascotFigure state={mascot.state} urgency={mascot.urgency} />
      </div>

      {/* The question sits directly under the mascot: it is Kiku talking, not
          a system dialog, and it must not look like one. */}
      {feedback !== null ? (
        <FeedbackPrompt
          // Remount per question, so a half-typed name never carries over to a
          // different sound.
          key={feedback.id}
          request={feedback}
          onAnswer={(answer) => {
            void runtime.answerFeedback(feedback.id, answer);
          }}
        />
      ) : null}

      <div className="kiku-stage__panel">
        {clickThrough ? (
          <p className="kiku-stage__passthrough" role="status">
            마우스 클릭이 통과하는 중이에요.{' '}
            {clickThroughShortcut === null
              ? '트레이 아이콘에서 끌 수 있어요.'
              : `${formatAccelerator(clickThroughShortcut)} 또는 트레이 아이콘에서 끌 수 있어요.`}
          </p>
        ) : null}

        <div className="kiku-stage__row">
          <ListeningBadge
            listening={mascot.listening}
            error={error}
            onToggle={() => {
              void (mascot.listening ? runtime.stop() : runtime.start());
            }}
          />
          {windowControls !== undefined ? (
            <WindowControls clickThrough={clickThrough} {...windowControls} />
          ) : null}
        </div>

        <RecognitionBadge status={recognition} taughtCount={taughtSounds.length} />

        <HistoryPanel
          entries={log}
          unseenCount={unseenCount}
          onOpen={() => {
            setLastSeenAt(Date.now());
          }}
          showModelDetail={devVisible}
        />

        {devVisible ? (
          <>
            <p className="kiku-stage__state">
              상태 <strong>{STATE_LABELS[mascot.state]}</strong>
              <code>{mascot.state}</code>
            </p>
            <DevControls runtime={runtime} simulated={simulated} />
          </>
        ) : null}
      </div>
    </div>
  );
}
