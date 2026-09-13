import type { SimulatedSoundSource } from '@kiku/audio';
import { DEV_EVENTS } from '@kiku/core';
import type { KikuRuntime } from '@kiku/core';

export interface DevControlsProps {
  readonly runtime: KikuRuntime;
  readonly simulated: SimulatedSoundSource;
}

/**
 * Development-only event injection.
 *
 * Each button emits a classifier label into the simulated source and stops
 * there. It does not set mascot state, does not touch React state, and does not
 * shortcut judgment - the full
 * `SoundEvent -> pipeline -> judgment -> MascotCommand -> state machine` path
 * runs, which is the only reason this panel is worth having.
 *
 * Render it behind `import.meta.env.DEV`.
 */
export function DevControls({ runtime, simulated }: DevControlsProps): React.JSX.Element {
  return (
    <section className="kiku-dev" aria-label="개발용 이벤트 시뮬레이터">
      <h2 className="kiku-dev__title">DEV · 이벤트 시뮬레이터</h2>
      <div className="kiku-dev__grid">
        {DEV_EVENTS.map((definition) => (
          <button
            key={definition.id}
            type="button"
            className="kiku-dev__button"
            onClick={() => {
              simulated.emit(definition.emission);
            }}
          >
            {definition.title}
            <span className="kiku-dev__label">{definition.emission.label}</span>
          </button>
        ))}
        <button
          type="button"
          className="kiku-dev__button kiku-dev__button--reset"
          onClick={() => {
            runtime.reset();
          }}
        >
          초기화
          <span className="kiku-dev__label">reset</span>
        </button>
      </div>
    </section>
  );
}
