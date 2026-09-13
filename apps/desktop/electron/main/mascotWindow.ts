import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';

export interface MascotWindowOptions {
  readonly isDev: boolean;
}

const WINDOW_WIDTH = 340;
/** Production is mascot, bubble and a small status panel. Dev adds the tools. */
const WINDOW_HEIGHT = 470;
const DEV_WINDOW_HEIGHT = 660;
const SCREEN_MARGIN = 24;

/**
 * The mascot window.
 *
 * Transparent, frameless and always on top so that Kiku sits on the desktop
 * rather than in a window. `resizable: false` is deliberate: the mascot has one
 * size, and a resize handle would give the illusion of a normal app window.
 *
 * Security posture (see docs and CLAUDE.md - do not relax any of these):
 *  - contextIsolation: true
 *  - nodeIntegration: false
 *  - sandbox: true
 *  - webSecurity left on
 *  - a preload script is the only bridge, and it exposes four methods
 */
export function createMascotWindow(options: MascotWindowOptions): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();

  const height = options.isDev ? DEV_WINDOW_HEIGHT : WINDOW_HEIGHT;

  const window = new BrowserWindow({
    width: WINDOW_WIDTH,
    height,
    x: workArea.x + workArea.width - WINDOW_WIDTH - SCREEN_MARGIN,
    y: workArea.y + workArea.height - height - SCREEN_MARGIN,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: !options.isDev,
    alwaysOnTop: true,
    // A transparent window with a background colour set is opaque on Windows.
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // The renderer is a single trusted bundle; no remote content is ever loaded.
      allowRunningInsecureContent: false,
    },
  });

  // Float above full-screen apps too, otherwise Kiku is invisible exactly when
  // someone is least likely to be watching the rest of the screen.
  window.setAlwaysOnTop(true, 'screen-saver');
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  window.once('ready-to-show', () => {
    window.show();
  });

  if (options.isDev) attachRendererDiagnostics(window);

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (options.isDev && devServerUrl !== undefined) {
    void window.loadURL(devServerUrl);
    // Opt in with `KIKU_DEVTOOLS=1`: a detached DevTools window on top of a
    // frameless mascot is more obstruction than help most of the time.
    if (process.env['KIKU_DEVTOOLS'] === '1') {
      window.webContents.openDevTools({ mode: 'detach' });
    }
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return window;
}

/**
 * Surface renderer failures in the terminal during development.
 *
 * Without this a crashed or throwing renderer just shows an empty transparent
 * window, which on a frameless always-on-top window looks identical to working
 * correctly. Dev only - it is never attached in a packaged build.
 */
function attachRendererDiagnostics(window: BrowserWindow): void {
  window.webContents.on('console-message', (event) => {
    // eslint-disable-next-line no-console -- this is the dev log bridge itself
    console.log(`[renderer:${event.level}] ${event.message}`);
  });

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer] process gone:', details.reason, details.exitCode);
  });

  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[renderer] failed to load ${url}: ${description} (${code})`);
  });
}
