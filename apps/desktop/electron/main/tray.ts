import { Menu, Tray, screen } from 'electron';
import type { BrowserWindow } from 'electron';
import { createTrayIcon } from './trayIcon.ts';
import type { ClickThroughController } from './clickThrough.ts';

export interface MascotTrayOptions {
  readonly window: BrowserWindow;
  readonly clickThrough: ClickThroughController;
  readonly onQuit: () => void;
}

/**
 * The tray icon and its menu.
 *
 * This is not decoration. A frameless, always-on-top window with no chrome has
 * no close button, and it is draggable, so it can be pushed off the edge of the
 * screen and become unreachable.
 *
 * It is also not sufficient on its own: Windows 11 files new tray icons behind
 * an overflow chevron, so anything living *only* here is effectively hidden.
 * Quit, recentre and click-through are all reachable from the in-window menu
 * too, and click-through additionally from a global shortcut.
 */
export function createMascotTray(options: MascotTrayOptions): Tray {
  const { window, clickThrough } = options;
  const tray = new Tray(createTrayIcon());

  const render = (): void => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: window.isVisible() ? '키쿠 숨기기' : '키쿠 보이기',
          click: () => {
            if (window.isVisible()) window.hide();
            else window.show();
          },
        },
        {
          label: '마우스 클릭 통과',
          type: 'checkbox',
          checked: clickThrough.enabled,
          // Only label a key if one actually registered.
          ...(clickThrough.shortcut === null ? {} : { accelerator: clickThrough.shortcut }),
          click: (item) => {
            clickThrough.set(item.checked);
          },
        },
        {
          label: '위치 초기화',
          // The window is draggable and has no chrome, so it can end up off the
          // edge of a display - or on a display that no longer exists.
          click: () => {
            moveToDefaultCorner(window);
            window.show();
          },
        },
        { type: 'separator' },
        { label: '종료', click: options.onQuit },
      ]),
    );
  };

  tray.setToolTip('Kiku');
  tray.on('double-click', () => {
    if (window.isVisible()) window.focus();
    else window.show();
  });

  // Anything that changes the state redraws the menu, so the checkbox can never
  // disagree with reality. Not unsubscribed: the tray and the controller are
  // both created once per window and released together when the app quits.
  clickThrough.subscribe(render);
  window.on('show', render);
  window.on('hide', render);

  render();
  return tray;
}

/** Bottom-right of the primary display's work area, where the window starts. */
export function moveToDefaultCorner(window: BrowserWindow): void {
  const { workArea } = screen.getPrimaryDisplay();
  const [width, height] = window.getSize();
  const margin = 24;

  window.setPosition(
    workArea.x + workArea.width - (width ?? 0) - margin,
    workArea.y + workArea.height - (height ?? 0) - margin,
  );
}
