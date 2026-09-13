import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '@kiku/shared';
import type { AppInfo, ClickThroughRequest, KikuBridge, ModelBundlePayload } from '@kiku/shared';

/**
 * The entire privileged surface available to the renderer.
 *
 * Deliberately not exposed, and not to be added later without a very good
 * reason: `ipcRenderer` itself, `require`, `process`, any filesystem or shell
 * helper, or any generic "invoke any channel" escape hatch.
 *
 * No channel here carries audio. The microphone is opened by the renderer
 * through `getUserMedia`, PCM is classified in that same process, and it is
 * released immediately - it never crosses into the main process at all.
 */
const bridge: KikuBridge = {
  getBehaviorConfig: (): Promise<unknown> => ipcRenderer.invoke(IPC_CHANNELS.getBehaviorConfig),

  getAppInfo: (): Promise<AppInfo> =>
    ipcRenderer.invoke(IPC_CHANNELS.getAppInfo) as Promise<AppInfo>,

  getModelBundle: (): Promise<ModelBundlePayload | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.getModelBundle) as Promise<ModelBundlePayload | null>,

  setClickThrough: async (request: ClickThroughRequest): Promise<void> => {
    // Re-validate on this side too: a bug in the renderer should not be able to
    // send a malformed payload to the main process.
    if (typeof request?.enabled !== 'boolean') {
      throw new TypeError('[kiku] setClickThrough expects { enabled: boolean }');
    }
    await ipcRenderer.invoke(IPC_CHANNELS.setClickThrough, { enabled: request.enabled });
  },

  quit: async (): Promise<void> => {
    await ipcRenderer.invoke(IPC_CHANNELS.quit);
  },

  resetWindowPosition: async (): Promise<void> => {
    await ipcRenderer.invoke(IPC_CHANNELS.resetWindowPosition);
  },

  onClickThroughChanged: (listener: (enabled: boolean) => void): (() => void) => {
    // Wrap rather than passing the listener to ipcRenderer directly: the
    // renderer must never receive the IpcRendererEvent, which carries a live
    // `sender` handle back into the main process.
    const handler = (_event: unknown, enabled: unknown): void => {
      if (typeof enabled === 'boolean') listener(enabled);
    };
    ipcRenderer.on(IPC_CHANNELS.clickThroughChanged, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.clickThroughChanged, handler);
    };
  },
};

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('kiku', bridge);
} else {
  // Should be unreachable: contextIsolation is forced on in mascotWindow.ts.
  throw new Error('[kiku] contextIsolation is disabled; refusing to expose the bridge');
}
