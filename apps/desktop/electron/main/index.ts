import { app, BrowserWindow, globalShortcut, ipcMain, shell } from 'electron';
import type { Tray } from 'electron';
import { IPC_CHANNELS, isClickThroughRequest } from '@kiku/shared';
import type { AppInfo, ClickThroughRequest, ModelBundlePayload } from '@kiku/shared';
import { readBehaviorConfigFile } from './behaviorConfigFile.ts';
import { createMascotWindow } from './mascotWindow.ts';
import { readModelBundle } from './modelBundle.ts';
import { createMascotTray, moveToDefaultCorner } from './tray.ts';
import { ClickThroughController } from './clickThrough.ts';

const isDev = !app.isPackaged;

let mascotWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let clickThrough: ClickThroughController | null = null;

/**
 * One window and a tray icon.
 *
 * The tray is not decoration: the window is frameless, always on top and has no
 * taskbar entry in production, so without it there is no way to quit, no way to
 * recover a window dragged off-screen, and no way to turn click-through back
 * off once it has swallowed every mouse event.
 */
function bootstrap(): void {
  const window = createMascotWindow({ isDev });
  mascotWindow = window;

  window.on('closed', () => {
    mascotWindow = null;
  });

  const controller = new ClickThroughController(window);
  clickThrough = controller;

  controller.subscribe((enabled) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.clickThroughChanged, enabled);
    }
  });

  // The keyboard route matters: enabling click-through from inside the window
  // makes that window unclickable, and the tray icon may be hidden in Windows'
  // overflow. Without this it is possible to enter a mode and not find the exit.
  const shortcut = controller.registerShortcut();
  if (shortcut === null) {
    console.warn(
      '[kiku] every click-through accelerator was already taken by another app. ' +
        'It stays reachable from the tray and the in-window menu, and the UI will not ' +
        'claim a keyboard shortcut exists.',
    );
  }

  tray = createMascotTray({
    window,
    clickThrough: controller,
    onQuit: () => {
      app.quit();
    },
  });
}

/**
 * Seven channels, of which one takes a payload and the rest take none. Every handler
 * validates what it is given and returns plain data - no handles, no paths, and
 * no filesystem or shell access is reachable from the renderer.
 *
 * `quit` and `resetWindowPosition` exist because a frameless window has no close
 * button and can be dragged somewhere it cannot be dragged back from.
 */
function registerIpc(): void {
  ipcMain.handle(IPC_CHANNELS.getBehaviorConfig, async (): Promise<unknown> => {
    return readBehaviorConfigFile({ isDev });
  });

  ipcMain.handle(IPC_CHANNELS.getModelBundle, async (): Promise<ModelBundlePayload | null> => {
    return readModelBundle({ isDev });
  });

  ipcMain.handle(IPC_CHANNELS.getAppInfo, (): AppInfo => {
    return {
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron ?? 'unknown',
      chromeVersion: process.versions.chrome ?? 'unknown',
      nodeVersion: process.versions.node,
      platform: process.platform,
      isDev,
      clickThroughShortcut: clickThrough?.shortcut ?? null,
    };
  });

  ipcMain.handle(IPC_CHANNELS.quit, (): void => {
    app.quit();
  });

  ipcMain.handle(IPC_CHANNELS.resetWindowPosition, (event): void => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window !== null) moveToDefaultCorner(window);
  });

  ipcMain.handle(IPC_CHANNELS.setClickThrough, (_event, payload: unknown): void => {
    if (!isClickThroughRequest(payload)) {
      throw new Error('[kiku] setClickThrough expects { enabled: boolean }');
    }
    // Through the controller, so the tray checkbox and the renderer stay in step
    // with whatever the window just did.
    const request: ClickThroughRequest = payload;
    clickThrough?.set(request.enabled);
  });
}

// A second instance would open a second mascot, which is confusing rather than useful.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mascotWindow === null) return;
    if (mascotWindow.isMinimized()) mascotWindow.restore();
    mascotWindow.focus();
  });

  void app.whenReady().then(() => {
    registerIpc();
    bootstrap();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) bootstrap();
    });
  });
}

app.on('window-all-closed', () => {
  // Windows and Linux: closing the mascot means quitting. macOS keeps the app
  // alive by convention; revisit when macOS support is actually built.
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  // Windows leaves a dead tray icon in the notification area until the Tray is
  // explicitly destroyed, and a global shortcut outlives the app unless released.
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = null;
  clickThrough = null;
});

/**
 * Hard security backstops, independent of anything the renderer does: nothing
 * may open a second window, and nothing may navigate away from the app.
 */
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
    const allowed =
      (devServerUrl !== undefined && url.startsWith(devServerUrl)) || url.startsWith('file://');
    if (!allowed) event.preventDefault();
  });
});
