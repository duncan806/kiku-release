import { useEffect, useMemo, useState } from 'react';
import { KikuStage } from '@kiku/ui';
import type { SimulatedSoundSource } from '@kiku/audio';
import {
  BUNDLED_BEHAVIOR_CONFIG,
  createBrowserKikuRuntime,
  resolveBehaviorConfig,
} from '@kiku/core';
import type { BehaviorConfig, KikuRuntime } from '@kiku/core';
import { ElectronModelSource } from './electronModelSource.ts';

/**
 * The Electron shell.
 *
 * Everything visible is `@kiku/ui`; this component only decides *where* the
 * runtime's config comes from (the main process reads `config/behavior.json`
 * from disk) and hands it over. The web demo does the same thing with a
 * different config source and renders the identical stage.
 */
export function App(): React.JSX.Element {
  const [config, setConfig] = useState<BehaviorConfig>(BUNDLED_BEHAVIOR_CONFIG);
  // Whether the preload bridge exists is knowable at first render, so decide it
  // here rather than by setting state from inside the effect.
  const [ready, setReady] = useState(() => window.kiku === undefined);

  // Pull the on-disk config once, so thresholds can be edited without a rebuild.
  useEffect(() => {
    let cancelled = false;

    const bridge = window.kiku;
    if (bridge === undefined) return;

    void bridge
      .getBehaviorConfig()
      .then((raw) => {
        if (cancelled) return;
        setConfig(resolveBehaviorConfig(raw));
        if (import.meta.env.DEV) {
          // Which config actually won matters when tuning thresholds, and it is
          // otherwise invisible.
          console.warn(
            raw === null
              ? '[kiku] config/behavior.json not found; using the bundled copy'
              : '[kiku] loaded config/behavior.json from disk',
          );
        }
      })
      .catch((error: unknown) => {
        console.warn('[kiku] could not read config/behavior.json; using the bundled copy', error);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) return <div className="kiku-boot" />;
  return <KikuDesktop config={config} />;
}

/**
 * Split out so the runtime is constructed exactly once, after the real config is
 * known. Rebuilding it on every config change would tear down the microphone.
 */
function KikuDesktop({ config }: { readonly config: BehaviorConfig }): React.JSX.Element {
  // Click-through is toggled from the tray, so the renderer has to be told:
  // in that mode nothing here responds to a click, and silently unresponsive
  // UI reads as broken.
  const [clickThrough, setClickThrough] = useState(false);
  // Which accelerator actually registered; null when every candidate was taken.
  const [shortcut, setShortcut] = useState<string | null>(null);

  useEffect(() => window.kiku?.onClickThroughChanged(setClickThrough), []);

  useEffect(() => {
    let cancelled = false;
    void window.kiku?.getAppInfo().then((info) => {
      if (!cancelled) setShortcut(info.clickThroughShortcut);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const { runtime, simulated } = useMemo<{
    runtime: KikuRuntime;
    simulated: SimulatedSoundSource;
  }>(
    () =>
      createBrowserKikuRuntime({
        config,
        // Real recognition when the model has been downloaded; the runtime falls
        // back to the mock classifier and reports it if not.
        modelSource: new ElectronModelSource(),
      }),
    [config],
  );

  useEffect(() => {
    // Start the simulated source immediately so the mascot is awake and the dev
    // pipeline is usable. The microphone source starts here too and reports an
    // error into the UI if permission is refused - it never fails silently.
    void runtime.start();
    // Stop, but do not dispose: disposal is terminal, and StrictMode's
    // double-invoked effect would kill the memoised runtime for good.
    return () => {
      void runtime.stop();
    };
  }, [runtime]);

  return (
    <KikuStage
      runtime={runtime}
      simulated={simulated}
      draggable
      clickThrough={clickThrough}
      clickThroughShortcut={shortcut}
      windowControls={{
        onQuit: () => void window.kiku?.quit(),
        onResetPosition: () => void window.kiku?.resetWindowPosition(),
        onToggleClickThrough: (enabled) => {
          setClickThrough(enabled);
          void window.kiku?.setClickThrough({ enabled });
        },
      }}
      showDevControls={import.meta.env.DEV}
    />
  );
}
