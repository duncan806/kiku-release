import { useCallback, useSyncExternalStore } from 'react';
import type { KikuRuntime, KikuRuntimeState } from '@kiku/core';

/**
 * Subscribe React to the runtime.
 *
 * The runtime is the source of truth, not React. Components read snapshots and
 * call runtime methods; nothing may reach into the mascot state directly, which
 * is what keeps the simulated and real audio paths identical.
 */
export function useKikuRuntime(runtime: KikuRuntime): KikuRuntimeState {
  const subscribe = useCallback(
    (onStoreChange: () => void) => runtime.subscribe(onStoreChange),
    [runtime],
  );
  const getSnapshot = useCallback(() => runtime.getState(), [runtime]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
