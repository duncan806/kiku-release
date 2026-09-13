/// <reference types="vite/client" />

import type { KikuBridge } from '@kiku/shared';

declare global {
  interface Window {
    /**
     * Injected by the preload script. Undefined in the web demo, which is why
     * every call site must guard rather than assume Electron.
     */
    readonly kiku?: KikuBridge;
  }
}

export {};
