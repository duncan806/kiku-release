import { useEffect, useRef, useState } from 'react';
import type { FeedbackAnswer, FeedbackRequest } from '@kiku/core';

export interface FeedbackPromptProps {
  readonly request: FeedbackRequest;
  readonly onAnswer: (answer: FeedbackAnswer) => void;
}

/**
 * Kiku asking what a sound was.
 *
 * The caller keys this on `request.id`, so a new question remounts the
 * component and a half-typed name is never carried into a different sound.
 *
 * Design constraints worth keeping:
 *  - Answering must be optional. The prompt expires on its own, and there is
 *    always a way out that is not an answer, because a mascot that demands
 *    responses gets muted.
 *  - The quick path is one click. Naming a sound is the deeper interaction and
 *    stays behind a second step.
 *  - When teaching cannot work - no embedding for this event - the option is
 *    not offered. An input box that silently discards the answer is worse than
 *    no input box.
 */
export function FeedbackPrompt({ request, onAnswer }: FeedbackPromptProps): React.JSX.Element {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (naming) inputRef.current?.focus();
  }, [naming]);

  const submitName = (): void => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    onAnswer({ kind: 'teach', name: trimmed });
  };

  return (
    <section className="kiku-ask" data-reason={request.reason} aria-live="polite">
      <header className="kiku-ask__header">
        <p className="kiku-ask__question">{request.question}</p>
        <button
          type="button"
          className="kiku-ask__close"
          onClick={() => {
            onAnswer({ kind: 'dismiss' });
          }}
          aria-label="닫기"
        >
          ✕
        </button>
      </header>

      {request.suggestion !== null && !naming ? (
        <p className="kiku-ask__suggestion">{request.suggestion}</p>
      ) : null}

      {naming ? (
        <div className="kiku-ask__naming">
          <label className="kiku-ask__label" htmlFor={`kiku-ask-${request.id}`}>
            이 소리의 이름
          </label>
          <input
            id={`kiku-ask-${request.id}`}
            ref={inputRef}
            className="kiku-ask__input"
            type="text"
            value={name}
            maxLength={40}
            placeholder="예: 우리 집 초인종"
            onChange={(event) => {
              setName(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitName();
              if (event.key === 'Escape') setNaming(false);
            }}
          />
          <div className="kiku-ask__actions">
            <button
              type="button"
              className="kiku-ask__button kiku-ask__button--primary"
              onClick={submitName}
              disabled={name.trim().length === 0}
            >
              기억할게요
            </button>
            <button
              type="button"
              className="kiku-ask__button"
              onClick={() => {
                setNaming(false);
              }}
            >
              취소
            </button>
          </div>
          <p className="kiku-ask__note">소리는 저장하지 않아요. 특징 값만 기기 안에 남습니다.</p>
        </div>
      ) : (
        <div className="kiku-ask__actions">
          {request.suggestion !== null ? (
            <button
              type="button"
              className="kiku-ask__button kiku-ask__button--primary"
              onClick={() => {
                onAnswer({ kind: 'correct' });
              }}
            >
              맞아요
            </button>
          ) : null}
          <button
            type="button"
            className="kiku-ask__button"
            onClick={() => {
              onAnswer({ kind: 'wrong' });
            }}
          >
            아니에요
          </button>
          {request.canTeach ? (
            <button
              type="button"
              className="kiku-ask__button"
              onClick={() => {
                setNaming(true);
              }}
            >
              이름 알려주기
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
