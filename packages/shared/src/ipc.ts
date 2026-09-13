/**
 * The complete contract between the Electron main process and the renderer.
 *
 * Deliberately tiny. The renderer has no filesystem, shell, or network privilege
 * granted through this bridge, and no channel here carries audio: the microphone
 * is opened by the renderer via `getUserMedia` and PCM never crosses a process
 * boundary at all.
 */

export const IPC_CHANNELS = {
  /** invoke -> the raw contents of config/behavior.json, validated by the renderer. */
  getBehaviorConfig: 'kiku:get-behavior-config',
  /** invoke -> static, non-identifying app/runtime versions for the dev HUD. */
  getAppInfo: 'kiku:get-app-info',
  /** invoke -> make the mascot window transparent to mouse input. */
  setClickThrough: 'kiku:set-click-through',
  /** invoke -> the vendored model's bytes, or null when it is not downloaded. */
  getModelBundle: 'kiku:get-model-bundle',
  /**
   * main -> renderer. Click-through can be toggled from the tray, and the
   * renderer has no other way to learn about a mode in which it stops receiving
   * mouse events. The only push channel, and it carries one boolean.
   */
  clickThroughChanged: 'kiku:click-through-changed',
  /** invoke -> quit. A frameless window has no close button of its own. */
  quit: 'kiku:quit',
  /** invoke -> put the window back in its default corner, if it was dragged away. */
  resetWindowPosition: 'kiku:reset-window-position',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export interface AppInfo {
  readonly appVersion: string;
  readonly electronVersion: string;
  readonly chromeVersion: string;
  readonly nodeVersion: string;
  readonly platform: string;
  readonly isDev: boolean;
  /**
   * The global accelerator that toggles click-through, or null when every
   * candidate was already taken by another application. The UI must not promise
   * a key that does nothing.
   */
  readonly clickThroughShortcut: string | null;
}

export interface ClickThroughRequest {
  readonly enabled: boolean;
}

/** Runtime validation for the one channel that accepts renderer input. */
export function isClickThroughRequest(value: unknown): value is ClickThroughRequest {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { enabled?: unknown }).enabled === 'boolean'
  );
}

/**
 * A local model, delivered as bytes.
 *
 * Weights are not audio, so moving them across the process boundary is fine -
 * and it is what lets the renderer keep `connect-src 'none'` while still
 * running a real classifier. Nothing travels in the other direction.
 */
export interface ModelBundlePayload {
  readonly id: string;
  readonly modelTopology: unknown;
  readonly weightSpecs: readonly unknown[];
  readonly weightData: ArrayBuffer;
  readonly classMapCsv: string;
}

/** Shape exposed on `window.kiku` by the preload script. */
export interface KikuBridge {
  getBehaviorConfig(): Promise<unknown>;
  getAppInfo(): Promise<AppInfo>;
  setClickThrough(request: ClickThroughRequest): Promise<void>;
  /** Resolves to null when the model has not been downloaded. */
  getModelBundle(): Promise<ModelBundlePayload | null>;
  /** Subscribe to click-through changes made from the tray. Returns an unsubscribe. */
  onClickThroughChanged(listener: (enabled: boolean) => void): () => void;
  quit(): Promise<void>;
  resetWindowPosition(): Promise<void>;
}
