import { useEffect, useMemo } from 'react';
import { KikuStage } from '@kiku/ui';
import type { SimulatedSoundSource } from '@kiku/audio';
import { BUNDLED_BEHAVIOR_CONFIG, createBrowserKikuRuntime } from '@kiku/core';
import type { KikuRuntime } from '@kiku/core';

/**
 * Browser demo.
 *
 * The point of this app is that it contains no mascot logic: it imports the same
 * `<KikuStage/>` as the Electron renderer and differs only in where the config
 * comes from (bundled, since there is no main process to read the file) and in
 * painting a page background, which Electron must not do.
 */
export function App(): React.JSX.Element {
  const { runtime, simulated } = useMemo<{
    runtime: KikuRuntime;
    simulated: SimulatedSoundSource;
  }>(
    () =>
      createBrowserKikuRuntime({
        config: BUNDLED_BEHAVIOR_CONFIG,
        // A browser tab should not grab the microphone on load; the demo exists
        // to show the behaviour pipeline, not to listen.
        enableMicrophone: false,
      }),
    [],
  );

  useEffect(() => {
    void runtime.start();
    // Stop, but do not dispose: disposal is terminal, and StrictMode's
    // double-invoked effect would kill the memoised runtime for good.
    return () => {
      void runtime.stop();
    };
  }, [runtime]);

  return (
    <main className="demo">
      <header className="demo__header">
        <h1 className="demo__title">Kiku</h1>
        <p className="demo__subtitle">
          환경음을 마스코트의 표정과 말풍선으로 보여주는 데스크톱 마스코트의 웹 데모입니다. 아래
          버튼은 실제 오디오 모델이 만들어낼 이벤트를 그대로 흉내 냅니다.
        </p>
        <p className="demo__disclaimer">
          Kiku는 안전 장비가 아닙니다. 화재경보기, 가스경보기, 응급 알림 장치를 대체할 수 없습니다.
        </p>
      </header>

      <div className="demo__stage">
        <KikuStage runtime={runtime} simulated={simulated} showDevControls />
      </div>
    </main>
  );
}
