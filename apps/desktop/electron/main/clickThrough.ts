import { globalShortcut } from 'electron';
import type { BrowserWindow } from 'electron';

/**
 * Escape hatches, in preference order.
 *
 * More than one because a global accelerator is a shared resource: on the
 * machine this was developed on, `Ctrl+Alt+K` was already owned by another app
 * and silently failed to register. A single hardcoded shortcut means the UI ends
 * up promising a key that does nothing.
 */
export const CLICK_THROUGH_SHORTCUTS = [
  'CommandOrControl+Alt+K',
  'CommandOrControl+Alt+Shift+K',
  'CommandOrControl+Shift+F9',
  'Alt+Shift+F9',
] as const;

/**
 * Owns the click-through mode.
 *
 * It needs a single owner because three things can change it - the tray menu,
 * the in-window menu, and a global shortcut - and all three have to agree. Before
 * this existed the tray kept its own copy, so toggling from the window left the
 * tray checkbox showing the opposite of reality.
 *
 * The global shortcut is not a convenience. Turning click-through on from inside
 * the window makes that window unclickable, and Windows 11 hides new tray icons
 * behind an overflow chevron - so without a keyboard route it is possible to
 * enable a mode and have no obvious way to leave it.
 */
export class ClickThroughController {
  readonly #window: BrowserWindow;
  readonly #listeners = new Set<(enabled: boolean) => void>();
  #enabled = false;
  #shortcut: string | null = null;

  constructor(window: BrowserWindow) {
    this.#window = window;
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  /** The accelerator that actually registered, or null if none did. */
  get shortcut(): string | null {
    return this.#shortcut;
  }

  set(enabled: boolean): void {
    if (this.#enabled === enabled) return;
    this.#enabled = enabled;

    if (!this.#window.isDestroyed()) {
      // `forward: true` keeps mouse-move events flowing, so the renderer can
      // still react visually while clicks land on whatever is underneath.
      this.#window.setIgnoreMouseEvents(enabled, { forward: true });
    }

    for (const listener of this.#listeners) listener(enabled);
  }

  toggle(): void {
    this.set(!this.#enabled);
  }

  subscribe(listener: (enabled: boolean) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Claim the first accelerator the OS will give us.
   *
   * `globalShortcut.register` returns false rather than throwing when another
   * application already owns the combination, so each candidate has to be
   * checked. Returns the winner, or null when every candidate is taken - in
   * which case the UI must not claim a keyboard route exists.
   */
  registerShortcut(): string | null {
    for (const accelerator of CLICK_THROUGH_SHORTCUTS) {
      if (globalShortcut.isRegistered(accelerator)) continue;

      const registered = globalShortcut.register(accelerator, () => {
        this.toggle();
      });

      if (registered) {
        this.#shortcut = accelerator;
        return accelerator;
      }
    }

    this.#shortcut = null;
    return null;
  }
}
